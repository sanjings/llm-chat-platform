import {
  Controller,
  Get,
  Post,
  Body,
  Res,
  Logger,
  BadRequestException,
  HttpException,
  ConflictException
} from '@nestjs/common';
import { ChatService } from '../services/chat.services';
import { accumulateAssistantFromSseChunk, type AssistantSseState } from '../utils/assistant-sse';
import {
  classifyStreamError,
  formatChatStreamError,
  saveFailureMessage,
  type ChatStreamErrorCode
} from '../utils/chat-stream-events';
import { appendQuotaNotice, QUOTA_EXHAUSTED_CODE, sessionIdOf } from '../utils/quota-exhausted';
import { formatSafeUpstreamErrorForLog } from '../utils/upstream-error-log';
import { ChatCompressDto, ChatDto, ChatModelListDto, ChatStreamCancelDto } from '../dtos/chat.dto';
import { type Response } from 'express';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import type { JwtPayload } from 'src/modules/auth/interfaces/jwt-payload.interface';
import { ApiBody, ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import { StandardResponse } from 'src/common/response/standard.response';
import { ActiveStreamRegistry } from '../utils/active-stream-registry';

type FinishReason = 'end' | 'error' | 'disconnect' | 'cancel';

type StreamFailure = { code: ChatStreamErrorCode; message: string };
type SaveAssistantResult = { saved: boolean; assistantMessageId: number | null };

const persistedMessageIdOf = (error: unknown, key: 'userMessageId' | 'assistantMessageId'): number | undefined => {
  if (!error || typeof error !== 'object') return undefined;
  const value = (error as { userMessageId?: unknown; assistantMessageId?: unknown })[key];
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
};

@Controller('chat')
@ApiTags('chat')
@ApiProduces('text/event-stream')
@ApiOkResponse({ schema: { type: 'string', example: 'data: {...}\\n\\n' } })
export class ChatController {
  private readonly logger = new Logger(ChatController.name);

  constructor(
    private readonly chatService: ChatService,
    private readonly activeStreams: ActiveStreamRegistry
  ) {}

  @Get('models')
  @ApiOperation({ summary: '当前部署的可选模型、默认模型，以及平台或当前用户是否已配置对应服务商密钥' })
  @ApiOkResponse({ type: ChatModelListDto })
  @ApiProduces('application/json')
  async listModels(@CurrentUser() user: JwtPayload) {
    return {
      models: await this.chatService.listSelectableModelsForUser(user.sub),
      defaultModelId: this.chatService.defaultModelId()
    };
  }

  @Post('stream')
  @ApiOperation({ summary: '流式聊天' })
  @ApiBody({ type: ChatDto })
  @ApiProduces('text/event-stream')
  async chatStream(@Body() body: ChatDto, @CurrentUser() user: JwtPayload, @Res() res: Response) {
    const requestedSessionId = body.sessionId?.trim();
    const active = requestedSessionId ? this.activeStreams.get(requestedSessionId) : undefined;
    if (active && active.userId === user.sub) {
      throw new ConflictException('当前会话正在生成回复，请先停止或等待完成');
    }

    let chatResult: Awaited<ReturnType<ChatService['chatStream']>>;
    try {
      chatResult = await this.chatService.chatStream(
        user.sub,
        body.messages,
        body.sessionId,
        body.modelId,
        body.responseFormat,
        {
          sessionId: body.sessionId,
          editUserMessageId: body.editUserMessageId,
          regenerateAssistantMessageId: body.regenerateAssistantMessageId
        },
        body.systemPrompt,
        body.enableThinking
      );
    } catch (error) {
      // 参数/权限类异常保持 Nest 原有响应；上游超时、连不上、额度用尽等在这里给出明确 JSON 错误。
      if (error instanceof HttpException) throw error;
      const failure = classifyStreamError(error);
      this.logger.error(`发起 AI 流式请求失败 ${formatSafeUpstreamErrorForLog(error)}`);
      const sessionId = sessionIdOf(error);
      if (sessionId) res.setHeader('session-id', sessionId);
      const rejectedSource = (error as { keySource?: string }).keySource;
      if (rejectedSource === 'user' || rejectedSource === 'platform') {
        res.setHeader('key-source', rejectedSource);
      }
      const userMessageId = persistedMessageIdOf(error, 'userMessageId');
      const assistantMessageId = persistedMessageIdOf(error, 'assistantMessageId');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.json(
        new StandardResponse(500, failure.message, {
          code: failure.code,
          ...(sessionId ? { sessionId } : {}),
          ...(userMessageId ? { userMessageId } : {}),
          ...(assistantMessageId ? { assistantMessageId } : {})
        })
      );
      return;
    }

    const { stream, sessionId, provider, rewrite, keySource, modelId, userMessageId } = chatResult;
    const sseState: AssistantSseState = { lineBuf: '', content: '', reasoning: '', reasoningCursor: '' };

    /** end / error / 客户端断开只会落库一次，避免重复助手消息。 */
    let finalized = false;
    let clientDisconnected = false;
    /** 协作停止时先置位再 destroy 上游，避免 destroy 同步触发的 error 被当成上游失败。 */
    let cancelRequested = false;

    const flushTrailingLine = () => {
      if (sseState.lineBuf.trim()) {
        accumulateAssistantFromSseChunk(provider, sseState, Buffer.from('\n'));
      }
    };

    const writeErrorEvent = (
      code: Parameters<typeof formatChatStreamError>[0],
      message: string,
      assistantMessageId?: number | null,
      userId?: number
    ) => {
      if (!res.headersSent || res.writableEnded || clientDisconnected) return;
      res.write(formatChatStreamError(code, message, assistantMessageId, userId));
    };

    /**
     * 正文或思考有其一就算已生成内容；两者都空才无需保存。
     * 就地改写只在生成成功（或用户主动停止且已有内容）时提交，失败和断线都保持原历史。
     */
    const saveAssistantIfAny = async (commitRewrite = false): Promise<SaveAssistantResult> => {
      flushTrailingLine();
      const hasContent = Boolean(sseState.content.trim() || sseState.reasoning.trim());
      const usage = sseState.usage ?? null;
      if (rewrite) {
        if (!commitRewrite || !hasContent) return { saved: true, assistantMessageId: null };
        try {
          await this.chatService.commitRewrite(user.sub, rewrite, sseState.content, sseState.reasoning, usage);
          return { saved: true, assistantMessageId: null };
        } catch (error) {
          this.logger.error(`提交改写历史失败，sessionId=${sessionId}`, error as Error);
          return { saved: false, assistantMessageId: null };
        }
      }
      if (!hasContent) return { saved: true, assistantMessageId: null };
      try {
        const savedMessage = await this.chatService.saveAssistantMsg(
          user.sub,
          sessionId,
          sseState.content,
          sseState.reasoning,
          modelId,
          usage
        );
        return { saved: true, assistantMessageId: savedMessage?.id ?? null };
      } catch (error) {
        this.logger.error(`保存助手消息失败，sessionId=${sessionId}`, error as Error);
        return { saved: false, assistantMessageId: null };
      }
    };

    const finish = async (reason: FinishReason, error?: unknown, failureOverride?: StreamFailure) => {
      if (finalized) return;
      finalized = true;
      this.activeStreams.delete(sessionId);

      if (reason === 'disconnect') {
        // 浏览器已经断开，写不了提示。普通发送尽力落库；就地改写不提交，避免刷新后出现半成功的错误历史。
        clientDisconnected = true;
        await saveAssistantIfAny(false);
        return;
      }

      if (reason === 'error' && !res.headersSent) {
        const failure = classifyStreamError(error, { keySource });
        if (!res.writableEnded) {
          // 之前 setHeader 了 SSE，这里必须改回 JSON，前端才会按错误提示处理。
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.json(
            new StandardResponse(500, failure.message, {
              code: failure.code,
              sessionId,
              ...(userMessageId ? { userMessageId } : {})
            })
          );
        }
        return;
      }

      const saveResult = await saveAssistantIfAny(reason === 'end' || reason === 'cancel');
      if (reason === 'error') {
        const failure = failureOverride ?? classifyStreamError(error, { keySource });
        writeErrorEvent(failure.code, failure.message, saveResult.assistantMessageId, userMessageId);
      }
      if (!saveResult.saved) writeErrorEvent('save_failed', saveFailureMessage, null, userMessageId);
      if (!res.writableEnded) res.end();
    };

    const handleClientDisconnect = () => {
      if (res.writableEnded || finalized) return;
      void finish('disconnect');
      const destroyable = stream as NodeJS.ReadableStream & { destroy?: () => void };
      destroyable.destroy?.();
    };

    // 只把浏览器连接关闭当成用户停止 / 网络断开。
    // 上游 IncomingMessage 的 aborted 表示模型侧中断，应走 error，不能当成客户端断开，
    // 否则会跳过错误事件，前端可能一直等到超时。
    res.on('close', handleClientDisconnect);

    res.setHeader('session-id', sessionId);
    if (keySource) res.setHeader('key-source', keySource);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    stream.on('data', (chunk: Buffer) => {
      if (clientDisconnected || finalized) return;
      res.write(chunk);
      accumulateAssistantFromSseChunk(provider, sseState, chunk);
      // 上游 HTTP 200 但在 data 里直接报 error（如额度用尽）：不能静默结束，
      // 保存已有正文/思考后，以 error 事件把可读信息写给客户端。
      if (sseState.upstreamError) {
        const failure = classifyStreamError(sseState.upstreamError, { keySource });
        if (failure.code === QUOTA_EXHAUSTED_CODE) {
          sseState.content = appendQuotaNotice(sseState.content, failure.message);
        }
        void finish('error', undefined, failure);
      }
    });

    stream.on('error', (error: unknown) => {
      if (cancelRequested) return;
      void finish('error', error);
    });

    stream.on('end', () => {
      if (cancelRequested) return;
      void finish('end');
    });

    /** 协作停止：销毁上游流，仍按正常结束走保存与 save_failed 提示（SSE 还开着，客户端能看到）。 */
    const cancelCooperatively = async () => {
      if (finalized) return;
      cancelRequested = true;
      const destroyable = stream as NodeJS.ReadableStream & { destroy?: () => void };
      destroyable.destroy?.();
      await finish('cancel');
    };
    this.activeStreams.set(sessionId, { userId: user.sub, cancel: cancelCooperatively });
  }

  /**
   * 压缩会话早期对话为上下文摘要。
   * 先校验会话归属，再同步登记占位锁，防止压缩期间发消息/切模型/改写/重入。
   */
  @Post('compress')
  @ApiOperation({ summary: '压缩会话早期对话为上下文摘要（保留最近 4 条消息，增量合并旧摘要）' })
  @ApiBody({ type: ChatCompressDto })
  @ApiProduces('application/json')
  async compress(@Body() body: ChatCompressDto, @CurrentUser() user: JwtPayload) {
    const sessionId = body.sessionId?.trim();
    if (!sessionId) throw new BadRequestException('sessionId 不能为空');
    await this.chatService.findCompressBinding(user.sub, sessionId);
    if (this.activeStreams.has(sessionId)) {
      throw new ConflictException('当前会话正在生成回复，请先停止或等待完成');
    }
    const placeholder = { userId: user.sub, cancel: async () => undefined };
    this.activeStreams.set(sessionId, placeholder);
    try {
      return await this.chatService.compressSessionSummary(user.sub, sessionId);
    } finally {
      if (this.activeStreams.get(sessionId) === placeholder) {
        this.activeStreams.delete(sessionId);
      }
    }
  }

  /**
   * 协作停止进行中的流式回复。
   * 只能取消当前用户自己的流；流已结束或不存在时幂等返回成功。
   * 登记与删除都在 chatStream 里维护，这里只负责转发取消。
   */
  @Post('stream/cancel')
  @ApiOperation({ summary: '停止当前会话进行中的流式回复（保存已生成内容，失败时通过 SSE 事件提示）' })
  @ApiBody({ type: ChatStreamCancelDto })
  @ApiProduces('application/json')
  async cancelStream(@Body() body: ChatStreamCancelDto, @CurrentUser() user: JwtPayload) {
    const sessionId = body.sessionId?.trim();
    const entry = sessionId ? this.activeStreams.get(sessionId) : undefined;
    if (entry && entry.userId === user.sub && sessionId) {
      // 先删登记再取消，避免重入；取消内部由 finalized 保证只执行一次。
      this.activeStreams.delete(sessionId);
      try {
        await entry.cancel();
      } catch (error) {
        this.logger.error(`协作停止流失败，sessionId=${sessionId}`, error as Error);
      }
    }
    return StandardResponse.success(null);
  }
}
