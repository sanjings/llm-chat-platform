import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { SessionService, SESSION_SYSTEM_PROMPT_MAX_LENGTH } from 'src/modules/session/services/session.service';
import { PrismaService } from 'src/infrastructure/database/prisma.service';
import { lowerCaseToRole, roleToLowerCase } from 'src/utils/role.utils';
import type { ResponseFormatWire } from '../dtos/chat.dto';
import { decryptSecret } from 'src/common/crypto/secret-box';
import {
  attachUpstreamHttpBody,
  isQuotaExhausted,
  quotaExhaustedMessage,
  withSessionId
} from '../utils/quota-exhausted';
import { withKeySource, type ApiKeySource } from '../utils/user-provider-key';
import {
  ChatRewriteError,
  parseChatRewrite,
  rewriteDeleteWhere,
  type ChatRewriteFields,
  type PreparedRewrite
} from '../utils/chat-rewrite';
import { Role } from 'src/constants/role.const';
import type { AssistantUsage } from '../utils/assistant-sse';
import { classifyStreamError } from '../utils/chat-stream-events';
import {
  COMPRESS_MAX_TOKENS,
  COMPRESS_MIN_MESSAGES,
  COMPRESS_TIMEOUT_MS,
  buildCompressPromptMessages,
  buildCompressTranscript,
  extractCompressSummary,
  resolveCompressAnchorId,
  takeMessagesToCompress
} from '../utils/chat-compress';
import { ActiveStreamRegistry } from '../utils/active-stream-registry';
import {
  defaultLlmProviderFromEnv,
  missingKeyReason,
  platformApiKeyFor,
  resolveFrontendModel,
  resolveSelectableCatalog,
  type LlmProviderName,
  type ResolvedLlm
} from '../utils/model-catalog';

export { resolveFrontendModel, resolveSelectableCatalog };
export type { LlmProviderName, ResolvedLlm };

/** 和前端约定一致的消息结构 */
export type ChatStreamMessage = { role: string; content: string };
type ResponseFormat = ResponseFormatWire | undefined;
export type ModelThinkingMode = 'optional' | 'always' | 'unsupported';

export type SelectableChatModel = {
  id: string;
  provider: LlmProviderName;
  available: boolean;
  unavailableReason: string | null;
  thinkingMode: ModelThinkingMode;
  defaultThinking: boolean;
};

const DEFAULT_DASHSCOPE_MODEL = 'qwen3.7-plus';
const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';

const parsePositiveInt = (raw: string | undefined): number | null => {
  const text = raw?.trim();
  if (!text || !/^\d+$/.test(text)) return null;
  const value = Number(text);
  // 309 位全 9 会变成 Infinity；超过 MAX_SAFE_INTEGER 也会丢精度，都按非法值回退默认。
  return Number.isFinite(value) && Number.isSafeInteger(value) && value > 0 ? value : null;
};

const attachPersistedMessageIds = (error: unknown, ids: { userMessageId?: number; assistantMessageId?: number }) => {
  if (!error || typeof error !== 'object') return error;
  const target = error as { userMessageId?: number; assistantMessageId?: number };
  if (ids.userMessageId != null) target.userMessageId = ids.userMessageId;
  if (ids.assistantMessageId != null) target.assistantMessageId = ids.assistantMessageId;
  return error;
};

/**
 * 生成长度按模型区分，默认值依据（约 2026-11 官方文档）：
 * - 通义 qwen[3-9]*（含部署覆盖里的 qwen3.8-27b / qwen3.8-max-0902 等）：
 *   最大输出 131072，上下文 1M。兼容模式里 max_tokens 只限制最终回答（不含思维链），
 *   默认 16384 足以覆盖常规长文/长代码，又远低于上限，成本更可控。
 *   流式请求的 120s 是已连接 socket 的空闲/无数据超时，不是整段生成总时长上限；
 *   只要流里持续有 chunk 就不会因总时长超过 120s 中断，不要为了默认 16384 调整它。
 * - DeepSeek deepseek*：最大输出 384K；开启思考时官方 max_tokens 默认 65536（含思维链+回答），
 *   关闭思考时默认 8192。本项目会对 DeepSeek 开启思考，因此显式写 65536，保持与官方默认一致。
 * - 旧通义（qwen-max / qwen-plus / qwen-turbo / qwen2.5-* 等）与未知自定义模型：
 *   官方最大输出多为 8192（如 qwen-max），保守使用 8192，避免把 16k 打到只支持 8k 输出的旧模型上报错。
 * LLM_MAX_TOKENS 为正整数时覆盖所有模型；空、0、负数、非整数忽略并回退按模型默认。
 */
export const resolveModelMaxTokens = (model: string): number => {
  const envOverride = parsePositiveInt(process.env.LLM_MAX_TOKENS);
  if (envOverride !== null) return envOverride;
  if (/^deepseek/.test(model)) return 65536;
  if (/^qwen[3-9]/.test(model)) return 16384;
  return 8192;
};

/**
 * 现代 1M 上下文模型：通义 qwen[3-9]*（与思考开关同一判断），
 * DeepSeek 当前正式目录 deepseek-flash / deepseek-v4*。
 * 默认 40 条对话、64000 字符：约 20 轮近期对话；中文 6.4 万字约为数万 token 量级，
 * 远低于 1M 窗口，并给 16k–65k 输出留余量。
 * 其余模型（qwen-max 上下文约 32k、最大输入 30720，qwen2.5 以及未知自定义 ID）
 * 默认 24 条、24000 字符：比旧默认 12/12000 更宽，又能避免 64000 汉字把旧模型输入打满。
 */
const isModernContextModel = (model: string) =>
  /^qwen[3-9]/.test(model) || model === 'deepseek-flash' || /^deepseek-v[4-9]/.test(model);

export type ContextBudget = { maxMessages: number; maxChars: number };

/**
 * 上下文预算。LLM_CONTEXT_MAX_MESSAGES / LLM_CONTEXT_MAX_CHARS 可独立覆盖所有模型的对应预算，
 * 只接受正整数；空或非法值忽略并回退按模型默认。
 */
export const resolveContextBudget = (model: string): ContextBudget => {
  const modern = isModernContextModel(model);
  return {
    maxMessages: parsePositiveInt(process.env.LLM_CONTEXT_MAX_MESSAGES) ?? (modern ? 40 : 24),
    maxChars: parsePositiveInt(process.env.LLM_CONTEXT_MAX_CHARS) ?? (modern ? 64000 : 24000)
  };
};

/**
 * 第三方关闭思考契约的单一事实源：按线路与模型名决定思考能力档位。
 * - always：纯推理模型，固定开启，忽略 enableThinking: false
 * - optional：支持按需开关，默认开启
 * - unsupported：不向第三方发送任何思考字段
 */
export const resolveModelThinkingMode = (provider: LlmProviderName, model: string): ModelThinkingMode => {
  if (provider === 'dashscope') {
    if (/(?:^qwq|-thinking$)/i.test(model)) return 'always';
    if (/^qwen[3-9]/i.test(model)) return 'optional';
    return 'unsupported';
  }
  if (/^deepseek-reasoner$/i.test(model)) return 'always';
  if (/^deepseek/i.test(model)) return 'optional';
  return 'unsupported';
};

/** 思考开启/关闭档位的 max_tokens 规范化；LLM_MAX_TOKENS 优先。 */
const resolveThinkingMaxTokens = (provider: LlmProviderName, thinkingOn: boolean): number => {
  const envOverride = parsePositiveInt(process.env.LLM_MAX_TOKENS);
  if (envOverride !== null) return envOverride;
  if (!thinkingOn) return 8192;
  return provider === 'dashscope' ? 16384 : 65536;
};

/** 流式请求默认附带 stream_options.include_usage；LLM_INCLUDE_USAGE=false 时即时关闭。 */
const includeUsageEnabled = (): boolean => process.env.LLM_INCLUDE_USAGE?.trim().toLowerCase() !== 'false';

const upstreamStatusOf = (error: unknown): number | undefined => {
  if (!error || typeof error !== 'object') return undefined;
  const record = error as { upstreamStatus?: unknown; status?: unknown; response?: { status?: unknown } };
  const raw = record.upstreamStatus ?? record.response?.status ?? record.status;
  return typeof raw === 'number' ? raw : undefined;
};

/** 仅当上游返回 HTTP 400 且错误体明确提到 stream_options / include_usage 时需要去掉该字段重试。 */
export const isStreamOptionsUnsupportedError = (error: unknown): boolean => {
  if (upstreamStatusOf(error) !== 400) return false;
  if (!error || typeof error !== 'object') return false;
  const record = error as { upstreamBody?: unknown; response?: { data?: unknown } };
  let text = typeof record.upstreamBody === 'string' ? record.upstreamBody : '';
  if (!text) {
    const data = record.response?.data;
    if (typeof data === 'string') text = data;
    else if (data && typeof data === 'object') {
      try {
        text = JSON.stringify(data);
      } catch {
        text = '';
      }
    }
  }
  return /stream_options|include_usage/i.test(text);
};

export const CONTEXT_SUMMARY_SYSTEM_PREFIX =
  '以下是本会话早期对话的上下文摘要，请将其作为已发生的对话背景，在回答中保持与摘要一致：';

export const buildContextSummarySystemMessage = (summary: string): string =>
  `${CONTEXT_SUMMARY_SYSTEM_PREFIX}\n\n${summary.trim()}`;

/**
 * 按模型思考档位构造上游请求体。
 * - unsupported：禁止发送思考字段，max_tokens 8192
 * - always：强制开启，忽略 enableThinking: false（DashScope 16384 / DeepSeek 65536）
 * - optional：默认开启；关闭时显式传关闭字段（DashScope enable_thinking: false，DeepSeek thinking.type=disabled）且 max_tokens 8192
 */
export const buildProviderChatBody = (
  provider: LlmProviderName,
  model: string,
  messages: ChatStreamMessage[],
  enableThinking?: boolean
): Record<string, unknown> => {
  const thinkingMode = resolveModelThinkingMode(provider, model);
  const thinkingOn = thinkingMode === 'always' || (thinkingMode === 'optional' && enableThinking !== false);
  const body: Record<string, unknown> = {
    model,
    messages: messages.map((item) => ({ role: item.role, content: item.content })),
    stream: true,
    ...(includeUsageEnabled() ? { stream_options: { include_usage: true } } : {}),
    max_tokens: resolveThinkingMaxTokens(provider, thinkingOn)
  };
  if (provider === 'dashscope') {
    body.temperature = 0.7;
    if (thinkingMode !== 'unsupported') body.enable_thinking = thinkingOn;
  } else if (thinkingMode !== 'unsupported') {
    body.thinking = { type: thinkingOn ? 'enabled' : 'disabled' };
  }
  return body;
};

/** 压缩摘要使用非流式请求：关闭可选思考，max_tokens 不超过 4096。 */
export const buildCompressProviderBody = (
  provider: LlmProviderName,
  model: string,
  messages: ChatStreamMessage[],
  thinkingMode: ModelThinkingMode
): Record<string, unknown> => {
  const body: Record<string, unknown> = {
    model,
    messages: messages.map((item) => ({ role: item.role, content: item.content })),
    stream: false,
    max_tokens: Math.min(resolveThinkingMaxTokens(provider, false), COMPRESS_MAX_TOKENS)
  };
  if (provider === 'dashscope') {
    body.temperature = 0.7;
    if (thinkingMode === 'optional') body.enable_thinking = false;
  } else if (thinkingMode === 'optional') {
    body.thinking = { type: 'disabled' };
  }
  return body;
};

/**
 * 聊天业务：写库 + 调大模型。
 * 流式接口的细节在 Controller 里（转发 SSE、结束时把助手回复再写入数据库）。
 */
@Injectable()
export class ChatService {
  private readonly markdownSystemPrompt =
    process.env.LLM_MARKDOWN_SYSTEM_PROMPT || '请使用 Markdown 格式回答。标题、列表、代码块请按标准 Markdown 输出。';

  constructor(
    private readonly sessionService: SessionService,
    private readonly prisma: PrismaService,
    private readonly http: HttpService,
    private readonly activeStreams: ActiveStreamRegistry
  ) {}

  /** 用环境变量决定默认线路（未传 modelId，或 modelId 未命中映射时） */
  private llmProvider(): LlmProviderName {
    return defaultLlmProviderFromEnv();
  }

  /**
   * 未传 modelId 时的模型名，也是 GET /api/chat/models 的 defaultModelId。
   * LLM_MODEL 优先；不配则按 LLM_PROVIDER：通义 qwen3.7-plus，DeepSeek deepseek-flash。
   * 不另设一套默认值。可选列表被覆盖时，请把 LLM_MODEL 设成仍在列表中的 ID。
   */
  private resolveModel(explicit?: string): string {
    if (explicit?.trim()) return explicit.trim();
    if (process.env.LLM_MODEL?.trim()) return process.env.LLM_MODEL.trim();
    return this.llmProvider() === 'dashscope' ? DEFAULT_DASHSCOPE_MODEL : DEFAULT_DEEPSEEK_MODEL;
  }

  defaultModelId(): string {
    return this.resolveModel();
  }

  /** 一次请求内用哪个网关、哪个模型名 */
  private resolveLlmFromRequest(modelId?: string): ResolvedLlm {
    return resolveFrontendModel(
      modelId,
      { provider: this.llmProvider(), model: this.resolveModel() },
      resolveSelectableCatalog()
    );
  }

  /**
   * 各家密钥分开读。
   * 专有变量优先；LLM_API_KEY 只作为 LLM_PROVIDER 对应线路的兼容密钥，避免一把钥匙打到另一家。
   */
  private apiKeyFor(provider: LlmProviderName): string {
    return platformApiKeyFor(provider, this.llmProvider());
  }

  private async userApiKeyFor(userId: string, provider: LlmProviderName): Promise<string> {
    const row = await this.prisma.userProviderKey.findUnique({
      where: { userId_provider: { userId, provider } },
      select: { secret: true }
    });
    if (!row?.secret) return '';
    try {
      return decryptSecret(row.secret).trim();
    } catch {
      // 已配置但无法解密：按用户 Key 无效处理，不要悄悄回退到平台密钥。
      throw withKeySource(Object.assign(new Error('invalid api key'), { status: 401 }), 'user');
    }
  }

  /**
   * 优先使用当前用户为该服务商配置的 Key；未配置时再走平台密钥。
   * 两边都没有时拒绝，避免先写入会话。
   */
  private async resolveApiKeyFor(
    provider: LlmProviderName,
    userId: string
  ): Promise<{ key: string; source: ApiKeySource }> {
    const userKey = await this.userApiKeyFor(userId, provider);
    if (userKey) return { key: userKey, source: 'user' };
    const key = this.apiKeyFor(provider);
    if (!key) throw new BadRequestException(missingKeyReason(provider));
    return { key, source: 'platform' };
  }

  /** 给新会话选择器用：只暴露当前部署的可选模型，并写明缺哪家密钥。仅看平台密钥。 */
  listSelectableModels(): SelectableChatModel[] {
    return resolveSelectableCatalog().map((item) => {
      const available = Boolean(this.apiKeyFor(item.provider));
      const thinkingMode = resolveModelThinkingMode(item.provider, item.model);
      return {
        id: item.id,
        provider: item.provider,
        available,
        unavailableReason: available ? null : missingKeyReason(item.provider),
        thinkingMode,
        defaultThinking: thinkingMode !== 'unsupported'
      };
    });
  }

  /** 当前用户已配置自己的 Key 时，即使平台未配该服务商，对应模型也可选。 */
  async listSelectableModelsForUser(userId: string): Promise<SelectableChatModel[]> {
    const rows = await this.prisma.userProviderKey.findMany({
      where: { userId },
      select: { provider: true }
    });
    const userProviders = new Set(rows.map((row) => row.provider));
    return resolveSelectableCatalog().map((item) => {
      const available = Boolean(this.apiKeyFor(item.provider)) || userProviders.has(item.provider);
      const thinkingMode = resolveModelThinkingMode(item.provider, item.model);
      return {
        id: item.id,
        provider: item.provider,
        available,
        unavailableReason: available ? null : missingKeyReason(item.provider),
        thinkingMode,
        defaultThinking: thinkingMode !== 'unsupported'
      };
    });
  }

  /**
   * 规范化上下文：
   * - 过滤空消息
   * - 最后一条必须是 user
   * - 保留全部 system + 最近 N 条对话（N 由模型预算决定）
   * - 再按总字符预算从最老对话开始裁剪，永不删除最后一条当前 user prompt
   * - system / 末尾 user 受保护，允许略超字符预算；Markdown 说明（约 44 字符）在裁剪后追加，
   *   也不回头扩大裁剪，因此最终上下文可能比预算多出这一小段。
   */
  private normalizeContext(
    messages: ChatStreamMessage[],
    budget: ContextBudget,
    responseFormat?: ResponseFormat
  ): ChatStreamMessage[] {
    const cleaned = messages
      .filter((m) => typeof m?.content === 'string' && m.content.trim())
      .map((m) => ({ role: String(m.role), content: m.content.trim() }));

    if (!cleaned.length) {
      throw new BadRequestException('messages 不能为空');
    }
    if (cleaned[cleaned.length - 1].role !== 'user') {
      throw new BadRequestException('最后一条消息必须是 user');
    }

    const systems = cleaned.filter((m) => m.role === 'system');
    const dialog = cleaned.filter((m) => m.role !== 'system');
    const recentDialog = dialog.slice(-Math.max(1, budget.maxMessages));
    const merged = [...systems, ...recentDialog];

    const totalChars = () => merged.reduce((sum, m) => sum + m.content.length, 0);
    while (totalChars() > budget.maxChars) {
      // 只删最老的非 system 对话，且不删最后一条（当前 user prompt）
      const removableIndex = merged.findIndex((m, i) => m.role !== 'system' && i < merged.length - 1);
      if (removableIndex < 0) break;
      merged.splice(removableIndex, 1);
    }

    const shouldUseMarkdown = responseFormat === 'markdown';
    const hasMarkdownSystem = merged.some((m) => m.role === 'system' && /markdown/i.test(m.content));
    if (shouldUseMarkdown && !hasMarkdownSystem) {
      merged.unshift({ role: 'system', content: this.markdownSystemPrompt });
    }

    return merged;
  }

  async sendMsg(
    userId: string,
    role: string,
    content: string,
    sessionId?: string,
    opts?: {
      llmModelId?: string;
      modelId?: string;
      reasoning?: string;
      systemPrompt?: string;
      promptTokens?: number;
      completionTokens?: number;
    }
  ) {
    let realSessionId = sessionId?.trim() || undefined;
    if (!realSessionId || !(await this.sessionService.existSession(realSessionId, userId))) {
      const newSession = opts?.systemPrompt
        ? await this.sessionService.createSession(userId, content, opts.llmModelId, opts.systemPrompt)
        : await this.sessionService.createSession(userId, content, opts?.llmModelId);
      realSessionId = newSession.id;
    }

    const dbRole = lowerCaseToRole(role);
    const reasoning = opts?.reasoning?.trim();
    const modelId = dbRole === Role.ASSISTANT ? opts?.modelId?.trim() : undefined;
    const msg = await this.prisma.message.create({
      data: {
        sessionId: realSessionId,
        role: dbRole,
        content,
        ...(reasoning ? { reasoning } : {}),
        ...(modelId ? { modelId } : {}),
        ...(typeof opts?.promptTokens === 'number' ? { promptTokens: opts.promptTokens } : {}),
        ...(typeof opts?.completionTokens === 'number' ? { completionTokens: opts.completionTokens } : {})
      }
    });
    return { ...msg, role: roleToLowerCase(msg.role), sessionId: realSessionId };
  }

  /**
   * 1. 解析会话绑定与模型线路，缺密钥时直接拒绝，避免先写入会话
   * 2. 按解析后的模型套用上下文预算并规范化（校验最后一条必须是 user）
   * 3. 普通发送把用户这条话写入数据库；就地改写先不改库，等生成成功再提交
   * 4. 向大模型发起流式请求，把 Node 可读流交给 Controller 去 pipe 给浏览器
   */
  async chatStream(
    userId: string,
    messages: ChatStreamMessage[],
    sessionId?: string,
    modelId?: string,
    responseFormat?: ResponseFormat,
    rewriteFields?: ChatRewriteFields,
    systemPrompt?: string,
    enableThinking?: boolean
  ) {
    const requestedSessionId = sessionId?.trim() || undefined;
    let effectiveSessionId = requestedSessionId;
    let boundModelId: string | null = null;
    let sessionFound = false;
    let boundSystemPrompt: string | null = null;
    let boundContextSummary: string | null = null;
    let boundSummaryUpToMessageId: number | null = null;
    if (effectiveSessionId) {
      const binding = await this.sessionService.findSessionForChat(userId, effectiveSessionId);
      if (!binding) {
        effectiveSessionId = undefined;
      } else {
        sessionFound = true;
        boundModelId = binding.llmModelId?.trim() || null;
        boundSystemPrompt = binding.systemPrompt?.trim() || null;
        boundContextSummary = binding.contextSummary?.trim() || null;
        boundSummaryUpToMessageId =
          typeof binding.summaryUpToMessageId === 'number' &&
          Number.isSafeInteger(binding.summaryUpToMessageId) &&
          binding.summaryUpToMessageId > 0
            ? binding.summaryUpToMessageId
            : null;
      }
    }
    if (effectiveSessionId && this.activeStreams.has(effectiveSessionId)) {
      throw new ConflictException('当前会话正在生成回复，请先停止或等待完成');
    }
    // 已有会话的异步开流窗口也登记占位，防止并发 chatStream / updateModel 在流正式建立前穿插。
    const placeholderEntry = { userId, cancel: async () => undefined };
    const placeholderSessionId = sessionFound ? effectiveSessionId : undefined;
    if (placeholderSessionId) {
      this.activeStreams.set(placeholderSessionId, placeholderEntry);
    }
    const releasePlaceholder = () => {
      if (!placeholderSessionId) return;
      if (this.activeStreams.get(placeholderSessionId) === placeholderEntry) {
        this.activeStreams.delete(placeholderSessionId);
      }
    };

    try {
      const systemPromptProvided = systemPrompt !== undefined;
      const requestedSystemPrompt = systemPromptProvided ? systemPrompt?.trim() || '' : undefined;
      if (requestedSystemPrompt && requestedSystemPrompt.length > SESSION_SYSTEM_PROMPT_MAX_LENGTH) {
        throw new BadRequestException(`系统提示词不能超过 ${SESSION_SYSTEM_PROMPT_MAX_LENGTH} 字`);
      }
      const effectiveSystemPrompt =
        requestedSystemPrompt !== undefined ? requestedSystemPrompt || null : boundSystemPrompt;

      // 显式传入的模型优先于会话当前绑定模型；未传时沿用绑定模型。
      const reqModel = modelId?.trim();
      const effectiveModelInput = reqModel || boundModelId || undefined;
      const { provider, model } = this.resolveLlmFromRequest(effectiveModelInput);
      // 鉴权早于任何写库；新模型缺少可用密钥时直接 400，不篡改原会话绑定。
      const { key, source } = await this.resolveApiKeyFor(provider, userId);

      const messagesForContext = effectiveSystemPrompt
        ? [{ role: 'system', content: effectiveSystemPrompt }, ...messages]
        : messages;
      const baseNormalizedMessages = this.normalizeContext(
        messagesForContext,
        resolveContextBudget(model),
        responseFormat
      );
      const userContent = baseNormalizedMessages[baseNormalizedMessages.length - 1].content;

      let rewriteIntent;
      try {
        rewriteIntent = parseChatRewrite({
          sessionId: requestedSessionId,
          editUserMessageId: rewriteFields?.editUserMessageId,
          regenerateAssistantMessageId: rewriteFields?.regenerateAssistantMessageId
        });
      } catch (error) {
        if (error instanceof ChatRewriteError) {
          throw new BadRequestException(error.message);
        }
        throw error;
      }

      let normalizedMessages = baseNormalizedMessages;
      const rewriteAnchorId = rewriteIntent
        ? rewriteIntent.type === 'edit'
          ? rewriteIntent.userMessageId
          : rewriteIntent.assistantMessageId
        : null;
      // 摘要生效时由服务端权威从 DB 重装锚点后消息；改写位置 <= 摘要锚点时不注入旧摘要。
      const summaryActive =
        Boolean(effectiveSessionId) &&
        boundContextSummary !== null &&
        boundSummaryUpToMessageId !== null &&
        (rewriteAnchorId === null || rewriteAnchorId > boundSummaryUpToMessageId);
      if (summaryActive && effectiveSessionId && boundContextSummary && boundSummaryUpToMessageId !== null) {
        const historyMessages = await this.loadSummaryContextMessages(
          effectiveSessionId,
          boundSummaryUpToMessageId,
          rewriteIntent
        );
        normalizedMessages = this.normalizeContext(
          [
            ...(effectiveSystemPrompt ? [{ role: 'system', content: effectiveSystemPrompt }] : []),
            { role: 'system', content: buildContextSummarySystemMessage(boundContextSummary) },
            ...historyMessages,
            { role: 'user', content: userContent }
          ],
          resolveContextBudget(model),
          responseFormat
        );
      }

      if (rewriteIntent) {
        if (!sessionFound || !effectiveSessionId) {
          throw new BadRequestException('会话不存在');
        }
        const prepared = await this.prepareRewrite(rewriteIntent, userContent);
        const rewrite: PreparedRewrite = { ...prepared, modelId: model };
        try {
          const stream = await this.openProviderStream(provider, model, normalizedMessages, key, enableThinking);
          return { stream, sessionId: effectiveSessionId, provider, keySource: source, rewrite, modelId: model };
        } catch (error) {
          const enriched = withKeySource(await attachUpstreamHttpBody(error), source);
          // 生成失败时不改已有历史，也不写入额度提示，避免刷新后看起来像改写已成功。
          throw withSessionId(enriched, effectiveSessionId);
        }
      }

      const msg = await this.sendMsg(userId, 'user', userContent, effectiveSessionId, {
        // 新会话直接带上有效模型；已有会话等上游流打开成功后再更新绑定。
        llmModelId: sessionFound ? undefined : model,
        systemPrompt: effectiveSystemPrompt ?? undefined
      });

      // 已有会话且请求显式提供系统提示词时，同步更新（含清空）。
      if (systemPromptProvided && effectiveSessionId) {
        await this.sessionService.updateSystemPrompt?.(effectiveSessionId, userId, requestedSystemPrompt ?? null);
      }
      const realSessionId = msg.sessionId;
      try {
        const stream = await this.openProviderStream(provider, model, normalizedMessages, key, enableThinking);
        if (sessionFound && effectiveSessionId) {
          await this.sessionService.setSessionLlmModelId(effectiveSessionId, userId, model);
        }
        return {
          stream,
          sessionId: realSessionId,
          provider,
          keySource: source,
          modelId: model,
          userMessageId: typeof msg.id === 'number' ? msg.id : undefined
        };
      } catch (error) {
        const enriched = withKeySource(await attachUpstreamHttpBody(error), source);
        let savedAssistantMessageId: number | undefined;
        if (isQuotaExhausted(enriched)) {
          const saved = await this.saveAssistantMsg(
            userId,
            realSessionId,
            quotaExhaustedMessage(source),
            undefined,
            model
          );
          if (saved && typeof saved.id === 'number') savedAssistantMessageId = saved.id;
        }
        throw attachPersistedMessageIds(withSessionId(enriched, realSessionId), {
          userMessageId: typeof msg.id === 'number' ? msg.id : undefined,
          assistantMessageId: savedAssistantMessageId
        });
      }
    } catch (error) {
      releasePlaceholder();
      throw error;
    }
  }

  private async prepareRewrite(
    intent: NonNullable<ReturnType<typeof parseChatRewrite>>,
    userContent: string
  ): Promise<PreparedRewrite> {
    if (intent.type === 'edit') {
      const row = await this.prisma.message.findFirst({
        where: { id: intent.userMessageId, sessionId: intent.sessionId }
      });
      if (!row) throw new BadRequestException('消息不存在');
      if (row.role !== Role.USER) throw new BadRequestException('只能编辑用户消息');
      const content = userContent.trim();
      if (!content) throw new BadRequestException('编辑内容不能为空');
      return { type: 'edit', sessionId: intent.sessionId, userMessageId: intent.userMessageId, content };
    }

    const row = await this.prisma.message.findFirst({
      where: { id: intent.assistantMessageId, sessionId: intent.sessionId }
    });
    if (!row) throw new BadRequestException('消息不存在');
    if (row.role !== Role.ASSISTANT) throw new BadRequestException('只能重新生成助手消息');
    return {
      type: 'regenerate',
      sessionId: intent.sessionId,
      assistantMessageId: intent.assistantMessageId
    };
  }

  /**
   * 生成成功后再改写历史：更新/删除目标消息，并写入新的助手回复。
   * 必须在同一事务里完成，避免只删了后续消息却没有新回复。
   */
  async commitRewrite(
    userId: string,
    rewrite: PreparedRewrite,
    content: string,
    reasoning?: string,
    usage?: AssistantUsage | null
  ) {
    const text = content.trim();
    const thought = reasoning?.trim();
    if (!text && !thought) return;
    if (!(await this.sessionService.existSession(rewrite.sessionId, userId))) {
      throw new BadRequestException('会话不存在');
    }
    const modelId = rewrite.modelId?.trim() || undefined;
    const rewriteAnchorId = rewrite.type === 'edit' ? rewrite.userMessageId : rewrite.assistantMessageId;

    await this.prisma.$transaction(async (tx) => {
      if (rewrite.type === 'edit') {
        await tx.message.update({
          where: { id: rewrite.userMessageId },
          data: { content: rewrite.content }
        });
      }
      await tx.message.deleteMany({ where: rewriteDeleteWhere(rewrite) });
      await tx.message.create({
        data: {
          sessionId: rewrite.sessionId,
          role: Role.ASSISTANT,
          content: text,
          ...(thought ? { reasoning: thought } : {}),
          ...(modelId ? { modelId } : {}),
          ...(usage ? { promptTokens: usage.promptTokens, completionTokens: usage.completionTokens } : {})
        }
      });
      if (modelId) {
        await tx.session.update({
          where: { id: rewrite.sessionId },
          data: { llmModelId: modelId }
        });
      }
      // 改写位置 <= 摘要锚点时旧摘要失效；与历史改写同一事务原子清空，失败自动回滚。
      await tx.session.updateMany({
        where: { id: rewrite.sessionId, summaryUpToMessageId: { gte: rewriteAnchorId } },
        data: { contextSummary: null, summaryUpToMessageId: null }
      });
    });
  }

  /** 摘要生效时从 DB 取锚点之后的历史消息；改写只取改写位置之前的部分。 */
  private async loadSummaryContextMessages(
    sessionId: string,
    summaryUpToMessageId: number,
    rewriteIntent: ReturnType<typeof parseChatRewrite>
  ): Promise<ChatStreamMessage[]> {
    let upperBoundExclusive: number | null = null;
    if (rewriteIntent?.type === 'edit') {
      upperBoundExclusive = rewriteIntent.userMessageId;
    } else if (rewriteIntent?.type === 'regenerate') {
      const promptRow = await this.prisma.message.findFirst({
        where: { sessionId, id: { lt: rewriteIntent.assistantMessageId }, role: Role.USER },
        orderBy: { id: 'desc' },
        select: { id: true }
      });
      upperBoundExclusive = promptRow?.id ?? rewriteIntent.assistantMessageId;
    }
    const idFilter: { gt: number; lt?: number } = { gt: summaryUpToMessageId };
    if (upperBoundExclusive !== null) idFilter.lt = upperBoundExclusive;
    const rows = await this.prisma.message.findMany({
      where: { sessionId, id: idFilter },
      orderBy: { id: 'asc' },
      select: { role: true, content: true }
    });
    return rows
      .filter((row) => row.role === Role.USER || row.role === Role.ASSISTANT)
      .map((row) => ({ role: roleToLowerCase(row.role), content: row.content }));
  }

  private providerBaseUrl(provider: LlmProviderName): string {
    return provider === 'dashscope'
      ? (process.env.DASHSCOPE_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/$/, '')
      : (process.env.LLM_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/$/, '');
  }

  /**
   * 通义当前模型走 DashScope 的 OpenAI 兼容接口（北京旧域名仍可用）。
   * 思考在独立字段返回，正文仍是 content；参数按模型思考档位规范化。
   * 上游 400 明确拒绝 stream_options 时单次去掉该字段重试。
   */
  private async openProviderStream(
    provider: LlmProviderName,
    model: string,
    messages: ChatStreamMessage[],
    key: string,
    enableThinking?: boolean
  ) {
    const base = this.providerBaseUrl(provider);
    const body = buildProviderChatBody(provider, model, messages, enableThinking);
    const postStream = (requestBody: Record<string, unknown>) =>
      firstValueFrom(
        this.http.post(`${base}/chat/completions`, requestBody, {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`
          },
          responseType: 'stream',
          timeout: 120000
        })
      );

    try {
      const res = await postStream(body);
      return res.data as NodeJS.ReadableStream;
    } catch (error) {
      const attached = await attachUpstreamHttpBody(error);
      if (!('stream_options' in body) || !isStreamOptionsUnsupportedError(attached)) {
        throw attached;
      }
      const retryBody = { ...body };
      delete retryBody.stream_options;
      try {
        const retryRes = await postStream(retryBody);
        return retryRes.data as NodeJS.ReadableStream;
      } catch (retryError) {
        throw await attachUpstreamHttpBody(retryError);
      }
    }
  }

  async findCompressBinding(userId: string, sessionId: string) {
    const binding = await this.sessionService.findSessionForChat(userId, sessionId);
    if (!binding) throw new BadRequestException('会话不存在');
    return binding;
  }

  /**
   * 压缩会话早期对话为上下文摘要：保留最近 4 条消息，增量合并旧摘要。
   * 调用方（ChatController）负责 ActiveStreamRegistry 同步占位锁。
   */
  async compressSessionSummary(userId: string, sessionId: string) {
    const binding = await this.findCompressBinding(userId, sessionId);
    const messages = await this.prisma.message.findMany({
      where: { sessionId },
      orderBy: { id: 'asc' },
      select: { id: true, role: true, content: true }
    });
    const newAnchorId = resolveCompressAnchorId(messages);
    if (newAnchorId === null) {
      throw new BadRequestException(`当前对话不足 ${COMPRESS_MIN_MESSAGES} 条消息，无需压缩`);
    }
    const oldAnchorId =
      typeof binding.summaryUpToMessageId === 'number' && Number.isSafeInteger(binding.summaryUpToMessageId)
        ? binding.summaryUpToMessageId
        : null;
    if (oldAnchorId !== null && oldAnchorId >= newAnchorId) {
      throw new BadRequestException('当前对话的摘要已覆盖最新范围，无需重复压缩');
    }
    const oldSummary = oldAnchorId !== null ? binding.contextSummary?.trim() || null : null;
    const messagesToCompress = takeMessagesToCompress(
      messages.map((row) => ({ id: row.id, role: row.role, content: row.content })),
      oldAnchorId,
      newAnchorId
    );
    const transcript = buildCompressTranscript({ oldSummary, messages: messagesToCompress });
    if (!transcript.trim()) throw new BadRequestException('没有可压缩的对话内容');

    const modelInput = binding.llmModelId?.trim() || undefined;
    const { provider, model } = this.resolveLlmFromRequest(modelInput);
    const { key, source } = await this.resolveApiKeyFor(provider, userId);
    const thinkingMode = resolveModelThinkingMode(provider, model);
    const body = buildCompressProviderBody(provider, model, buildCompressPromptMessages(transcript), thinkingMode);

    let responseData: unknown;
    try {
      const response = await firstValueFrom(
        this.http.post(`${this.providerBaseUrl(provider)}/chat/completions`, body, {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`
          },
          timeout: COMPRESS_TIMEOUT_MS
        })
      );
      responseData = response.data;
    } catch (error) {
      const failure = classifyStreamError(await attachUpstreamHttpBody(error), { keySource: source });
      throw new HttpException(failure.message, HttpStatus.INTERNAL_SERVER_ERROR);
    }

    const summary = extractCompressSummary(responseData);
    if (!summary) throw new BadGatewayException('生成摘要失败，请稍后重试');

    return this.prisma.session.update({
      where: { id: sessionId },
      data: { contextSummary: summary, summaryUpToMessageId: newAnchorId },
      select: { contextSummary: true, summaryUpToMessageId: true }
    });
  }

  async saveAssistantMsg(
    userId: string,
    sessionId: string,
    content: string,
    reasoning?: string,
    modelId?: string,
    usage?: AssistantUsage | null
  ): Promise<{ id: number } | null> {
    const text = content.trim();
    const thought = reasoning?.trim();
    // 有思考但没有正文时，思考也算已生成内容，要落库；两者都空才不写。
    if (!text && !thought) return null;
    const saved = await this.sendMsg(userId, 'assistant', text, sessionId, {
      ...(thought ? { reasoning: thought } : {}),
      ...(modelId?.trim() ? { modelId: modelId.trim() } : {}),
      ...(usage ? { promptTokens: usage.promptTokens, completionTokens: usage.completionTokens } : {})
    });
    return { id: saved.id };
  }
}
