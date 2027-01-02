import { isQuotaExhausted, QUOTA_EXHAUSTED_MESSAGE } from './quota-exhausted';

export type AssistantStreamProvider = 'dashscope' | 'openai_compatible';

export type AssistantUsage = {
  promptTokens: number;
  completionTokens: number;
};

export type AssistantSseState = {
  lineBuf: string;
  /** 助手正文。思考过程不写入这里。 */
  content: string;
  reasoning: string;
  /** 已接收的思考全文，用来识别后续整段快照里新增的部分 */
  reasoningCursor: string;
  /** 上游在 HTTP 200 的 SSE data 里直接给出的 error 帧（如额度用尽），取第一条的可读信息。 */
  upstreamError?: string;
  /** 末尾 usage 帧解析结果；缺失或非法时保持 undefined，落库为 NULL。 */
  usage?: AssistantUsage;
};

export type AssistantSsePiece = {
  contentDelta: string;
  /** 通义 output.text：截至当前的整段正文。出现时覆盖 content，而不是再追加。 */
  contentFull?: string;
  reasoningDelta: string;
  /** message / output 上的思考。可能是增量，也可能是整段。 */
  reasoningSnapshot?: string;
};

const nonEmpty = (value: unknown) => (typeof value === 'string' && value ? value : '');

const asSafeNonNegativeInt = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

/**
 * 解析 SSE 末尾 usage（OpenAI 兼容格式）。prompt_tokens / completion_tokens
 * 必须都是非负安全整数，且至少一项 > 0，否则忽略（不阻断流、不伪造 0 tok）。
 */
export const readAssistantSseUsage = (json: Record<string, unknown>): AssistantUsage | undefined => {
  const usage = json.usage;
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return undefined;
  const record = usage as Record<string, unknown>;
  const promptTokens = asSafeNonNegativeInt(record.prompt_tokens);
  const completionTokens = asSafeNonNegativeInt(record.completion_tokens);
  if (promptTokens === null || completionTokens === null) return undefined;
  if (promptTokens === 0 && completionTokens === 0) return undefined;
  return { promptTokens, completionTokens };
};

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

/**
 * 思考字段两种形态都收：
 * - 比已有内容更长、且以前缀衔接：视为整段快照，只取新增尾巴
 * - 否则视为增量片段，直接接上
 * 更短的前缀快照忽略，避免回答阶段的空字段把已收到的思考清掉。
 */
export const absorbReasoning = (previous: string, incoming: string) => {
  if (!incoming) return { next: previous, delta: '' };
  if (incoming.startsWith(previous)) {
    return { next: incoming, delta: incoming.slice(previous.length) };
  }
  if (previous.startsWith(incoming)) {
    return { next: previous, delta: '' };
  }
  return { next: previous + incoming, delta: incoming };
};

/**
 * 常见供应商在 HTTP 200 的 SSE data 里直接给 error 帧：
 * - {"error": "Insufficient Balance"}
 * - {"error": {"message": "...", "type": "...", "code": "..."}}
 * 提取可读信息；对象没有 message/msg 时回退通用失败文案。
 * 只看顶层 error 字段，避免穷举各供应商格式；
 * 我们自己的 chat-error 协议帧（type: 'chat-error'）不在此列。
 */
export const upstreamErrorMessageFromFrame = (json: Record<string, unknown>): string | undefined => {
  if (json.type === 'chat-error') return undefined;
  const error = json.error;
  if (error === undefined || error === null) return undefined;
  if (isQuotaExhausted(json) || isQuotaExhausted(error)) return QUOTA_EXHAUSTED_MESSAGE;
  if (typeof error === 'string') return error.trim() || undefined;
  if (typeof error === 'object') {
    const record = error as Record<string, unknown>;
    const message = asText(record.message) || asText(record.msg);
    if (message && message.trim()) return message.trim();
  }
  return 'AI 服务响应失败，请稍后重试';
};

/**
 * 从一条 SSE JSON 里拆出正文和思考。
 * 增量字段：delta.content、delta.reasoning_content（没有则用 delta.reasoning）。
 * 通义旧格式：output.text 是整段正文。思考快照不并进正文。
 */
export const readAssistantSseJson = (
  json: Record<string, unknown>,
  options?: { dashscopeOutput?: boolean }
): AssistantSsePiece => {
  const choice = firstChoice(json);
  const delta = choice?.delta;
  const output = dashscopeOutput(json);
  const contentDelta = nonEmpty(delta?.content);
  const reasoningDelta = nonEmpty(delta?.reasoning_content) || nonEmpty(delta?.reasoning);

  let contentFull: string | undefined;
  if (!contentDelta && options?.dashscopeOutput) {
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

export const appendReasoningPiece = (
  state: Pick<AssistantSseState, 'reasoning' | 'reasoningCursor'>,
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

/** 边收供应商 SSE，边分开累积正文和思考。半行 JSON 留在 lineBuf。 */
export const accumulateAssistantFromSseChunk = (
  provider: AssistantStreamProvider,
  state: AssistantSseState,
  chunk: Buffer | string
) => {
  state.lineBuf += typeof chunk === 'string' ? chunk : chunk.toString();
  const lines = state.lineBuf.split('\n');
  state.lineBuf = lines.pop() ?? '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line.startsWith('data:')) continue;
    const jsonStr = line.replace(/^data:\s*/, '').trim();
    if (!jsonStr || jsonStr === '[DONE]') continue;
    try {
      const json = JSON.parse(jsonStr) as Record<string, unknown>;
      if (!state.upstreamError) {
        const upstreamMessage = upstreamErrorMessageFromFrame(json);
        if (upstreamMessage) state.upstreamError = upstreamMessage;
      }
      const piece = readAssistantSseJson(json, {
        dashscopeOutput: provider === 'dashscope'
      });
      if (piece.contentFull !== undefined) state.content = piece.contentFull;
      else state.content += piece.contentDelta;
      appendReasoningPiece(state, piece);
      const usage = readAssistantSseUsage(json);
      if (usage) state.usage = usage;
    } catch {
      // 半行 JSON，忽略
    }
  }
};
