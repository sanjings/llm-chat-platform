import { isQuotaExhausted, QUOTA_EXHAUSTED_CODE, quotaExhaustedMessage } from './quotaExhausted.ts';
import { INVALID_API_KEY_CODE, invalidApiKeyMessage, isInvalidApiKey, type ApiKeySource } from './invalidApiKey.ts';
import { isPersistedMessageId } from './messageRewrite.ts';

/**
 * 解析后端转发的 SSE。
 * 与后端 assistant-sse 同一规则：
 * - choices[0].delta.content：正文增量
 * - choices[0].delta.reasoning_content，没有则用 delta.reasoning：思考增量
 * - 通义 output.text：正文整段，只把变长的部分交给界面
 * - 思考快照不并进正文
 */
export type StreamTextDelta = {
  content: string;
  reasoning: string;
};

export type StreamUsage = {
  promptTokens: number;
  completionTokens: number;
};

const asSafeNonNegativeInt = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

/**
 * 解析 SSE 末尾 usage（OpenAI 兼容格式）。prompt_tokens / completion_tokens
 * 必须都是非负安全整数，且至少一项 > 0，否则忽略（不阻断流、不伪造 0 tok）。
 */
export const readStreamUsage = (json: Record<string, unknown>): StreamUsage | undefined => {
  const usage = json.usage;
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return undefined;
  const record = usage as Record<string, unknown>;
  const promptTokens = asSafeNonNegativeInt(record.prompt_tokens);
  const completionTokens = asSafeNonNegativeInt(record.completion_tokens);
  if (promptTokens === null || completionTokens === null) return undefined;
  if (promptTokens === 0 && completionTokens === 0) return undefined;
  return { promptTokens, completionTokens };
};

/** 与后端 utils/chat-stream-events.ts 同一套协议。 */
export type ChatStreamErrorCode =
  | 'upstream_error'
  | 'timeout'
  | 'connection_closed'
  | 'save_failed'
  | 'quota_exhausted'
  | 'invalid_api_key';

export type ChatStreamErrorEvent = {
  type: 'chat-error';
  code: ChatStreamErrorCode;
  message: string;
  /** 已落库的失败助手消息 ID；未保存或保存失败时不存在。 */
  assistantMessageId?: number;
  /** 普通发送已落库的用户消息 ID；改写或未写入时不存在。 */
  userMessageId?: number;
};

const CHAT_STREAM_ERROR_CODES: ChatStreamErrorCode[] = [
  'upstream_error',
  'timeout',
  'connection_closed',
  'save_failed',
  QUOTA_EXHAUSTED_CODE,
  INVALID_API_KEY_CODE
];

const fallbackErrorMessage = 'AI 服务异常，请稍后重试';

/** 上游 HTTP 200 流里 data.error 帧的通用失败文案，与后端 classifyStreamError 的兜底一致。 */
const upstreamDataErrorMessage = 'AI 服务响应失败，请稍后重试';

/**
 * 识别常见供应商在 HTTP 200 的 SSE data 里直接给出的 error 帧：
 * - {"error": "Insufficient Balance"}
 * - {"error": {"message": "...", "type": "...", "code": "..."}}
 * 我们自己的 chat-error 协议帧（type: 'chat-error'）不在此列。
 */
const asUpstreamDataError = (json: Record<string, unknown>, keySource?: ApiKeySource): ChatStreamErrorEvent | null => {
  if (json.type === 'chat-error') return null;
  if (!('error' in json) || json.error === null || json.error === undefined) return null;
  const error = json.error;
  if (isQuotaExhausted(json) || isQuotaExhausted(error)) {
    return { type: 'chat-error', code: QUOTA_EXHAUSTED_CODE, message: quotaExhaustedMessage(keySource) };
  }
  if (isInvalidApiKey(json) || isInvalidApiKey(error)) {
    return { type: 'chat-error', code: INVALID_API_KEY_CODE, message: invalidApiKeyMessage(keySource) };
  }
  // 不用上游原文，避免把密钥或调试信息带给前端。
  return { type: 'chat-error', code: 'upstream_error', message: upstreamDataErrorMessage };
};

const asChatStreamError = (value: unknown): ChatStreamErrorEvent | null => {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (record.type !== 'chat-error') return null;
  const code = CHAT_STREAM_ERROR_CODES.includes(record.code as ChatStreamErrorCode)
    ? (record.code as ChatStreamErrorCode)
    : 'upstream_error';
  const message =
    typeof record.message === 'string' && record.message.trim() ? record.message.trim() : fallbackErrorMessage;
  const assistantMessageId = isPersistedMessageId(record.assistantMessageId) ? record.assistantMessageId : undefined;
  const userMessageId = isPersistedMessageId(record.userMessageId) ? record.userMessageId : undefined;
  return {
    type: 'chat-error',
    code,
    message,
    ...(assistantMessageId != null ? { assistantMessageId } : {}),
    ...(userMessageId != null ? { userMessageId } : {})
  };
};

/** 服务端在流中报告的失败；在流结束后统一抛出，避免漏掉后面的保存失败提示。 */
export class ChatStreamError extends Error {
  readonly code: ChatStreamErrorCode;
  readonly events: ChatStreamErrorEvent[];
  readonly assistantMessageId?: number;
  readonly userMessageId?: number;

  constructor(events: ChatStreamErrorEvent[]) {
    const messages = Array.from(new Set(events.map((event) => event.message).filter(Boolean)));
    super(messages.join('；') || fallbackErrorMessage);
    this.name = 'ChatStreamError';
    this.code = events.find((event) => event.code === 'save_failed')?.code || events[0]?.code || 'upstream_error';
    this.assistantMessageId = events.find((event) => event.assistantMessageId != null)?.assistantMessageId;
    this.userMessageId = events.find((event) => event.userMessageId != null)?.userMessageId;
    this.events = events;
  }
}

type AssistantSsePiece = {
  contentDelta: string;
  contentFull?: string;
  reasoningDelta: string;
  reasoningSnapshot?: string;
};

type ReasoningCursor = {
  reasoning: string;
  reasoningCursor: string;
};

const nonEmpty = (value: unknown) => (typeof value === 'string' && value ? value : '');

const asText = (value: unknown) => (typeof value === 'string' ? value : undefined);

type StreamChoice = {
  delta?: Record<string, unknown>;
  message?: Record<string, unknown>;
};

type DashscopeOutput = {
  text?: unknown;
  reasoning_content?: unknown;
  choices?: { message?: { reasoning_content?: unknown } }[];
};

const firstChoice = (json: Record<string, unknown>): StreamChoice | undefined => {
  if (!Array.isArray(json.choices)) return undefined;
  const choice = json.choices[0];
  if (!choice || typeof choice !== 'object') return undefined;
  return choice as StreamChoice;
};

const dashscopeOutput = (json: Record<string, unknown>): DashscopeOutput | undefined => {
  if (!json.output || typeof json.output !== 'object') return undefined;
  return json.output as DashscopeOutput;
};

const absorbReasoning = (previous: string, incoming: string) => {
  if (!incoming) return { next: previous, delta: '' };
  if (incoming.startsWith(previous)) {
    return { next: incoming, delta: incoming.slice(previous.length) };
  }
  if (previous.startsWith(incoming)) {
    return { next: previous, delta: '' };
  }
  return { next: previous + incoming, delta: incoming };
};

const readAssistantSseJson = (json: Record<string, unknown>): AssistantSsePiece => {
  const choice = firstChoice(json);
  const delta = choice?.delta;
  const output = dashscopeOutput(json);
  const contentDelta = nonEmpty(delta?.content);
  const reasoningDelta = nonEmpty(delta?.reasoning_content) || nonEmpty(delta?.reasoning);

  let contentFull: string | undefined;
  if (!contentDelta) {
    const full = asText(output?.text);
    if (full !== undefined) contentFull = full;
  }

  let reasoningSnapshot: string | undefined;
  if (!reasoningDelta) {
    const snapshot =
      asText(choice?.message?.reasoning_content) ||
      asText(output?.choices?.[0]?.message?.reasoning_content) ||
      asText(output?.reasoning_content);
    if (snapshot) reasoningSnapshot = snapshot;
  }

  return {
    contentDelta,
    ...(contentFull !== undefined ? { contentFull } : {}),
    reasoningDelta,
    ...(reasoningSnapshot ? { reasoningSnapshot } : {})
  };
};

const appendReasoningPiece = (
  state: ReasoningCursor,
  piece: Pick<AssistantSsePiece, 'reasoningDelta' | 'reasoningSnapshot'>
) => {
  if (piece.reasoningDelta) {
    state.reasoning += piece.reasoningDelta;
    state.reasoningCursor += piece.reasoningDelta;
    return;
  }
  if (!piece.reasoningSnapshot) return;
  const absorbed = absorbReasoning(state.reasoningCursor, piece.reasoningSnapshot);
  state.reasoning += absorbed.delta;
  state.reasoningCursor = absorbed.next;
};

export async function readStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onDelta: (delta: StreamTextDelta) => void,
  options?: { keySource?: ApiKeySource; onUsage?: (usage: StreamUsage) => void }
) {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  /** DashScope output.text 已见到的整段正文 */
  let dashscopeContent = '';
  const reasoningState: ReasoningCursor = { reasoning: '', reasoningCursor: '' };
  const streamErrors: ChatStreamErrorEvent[] = [];
  let latestUsage: StreamUsage | undefined;
  let eventName = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmedLine = line.trim();
      if (!trimmedLine) {
        eventName = '';
        continue;
      }
      if (trimmedLine.startsWith('event:')) {
        eventName = trimmedLine.slice('event:'.length).trim();
        continue;
      }
      if (trimmedLine.startsWith('id:')) continue;

      if (!trimmedLine.startsWith('data:')) continue;

      const jsonStr = trimmedLine.replace(/^data:\s*/, '').trim();
      if (jsonStr === '[DONE]') {
        eventName = '';
        continue;
      }

      let json: Record<string, unknown>;
      try {
        json = JSON.parse(jsonStr) as Record<string, unknown>;
      } catch {
        // 半行 JSON
        eventName = '';
        continue;
      }

      // 自定义错误事件带 event 名和 data.type；正常模型 chunk 两个都没有。
      if (eventName === 'error' || eventName === 'chat-error' || json.type === 'chat-error') {
        streamErrors.push(
          asChatStreamError(json) || { type: 'chat-error', code: 'upstream_error', message: fallbackErrorMessage }
        );
        eventName = '';
        continue;
      }
      eventName = '';

      // 上游 data.error 帧（如额度用尽）：收进错误列表，流结束后统一抛出，避免静默结束。
      const upstreamError = asUpstreamDataError(json, options?.keySource);
      if (upstreamError) {
        streamErrors.push(upstreamError);
        continue;
      }

      const usage = readStreamUsage(json);
      if (usage) {
        latestUsage = usage;
        options?.onUsage?.(usage);
      }

      try {
        const piece = readAssistantSseJson(json);
        let content = '';
        if (piece.contentFull !== undefined) {
          if (piece.contentFull.length > dashscopeContent.length) {
            content = piece.contentFull.slice(dashscopeContent.length);
            dashscopeContent = piece.contentFull;
          }
        } else {
          content = piece.contentDelta;
        }
        const reasoningBefore = reasoningState.reasoning.length;
        appendReasoningPiece(reasoningState, piece);
        const reasoning = reasoningState.reasoning.slice(reasoningBefore);
        if (content || reasoning) onDelta({ content, reasoning });
      } catch {
        // 字段结构异常，忽略该 chunk
      }
    }
  }

  if (streamErrors.length) throw new ChatStreamError(streamErrors);
  return latestUsage;
}
