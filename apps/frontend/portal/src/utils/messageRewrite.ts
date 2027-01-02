/** 就地改写已发送消息：截断后续气泡，并在成功后把服务端 id 补回本地列表。 */

export type RewriteMessage = {
  id?: number;
  sessionId?: string;
  createTime?: string;
  role: string;
  content: string;
  localId?: string;
  requestId?: string;
  reasoning?: string | null;
  modelId?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
};

export const REGENERATE_EARLIER_CONFIRM_CONTENT = '重新生成该条回复将删除其后的所有对话内容，是否继续？';

export type RetryLocalTarget = {
  localId?: string;
  id?: number;
  requestId?: string;
};

export const isPersistedMessageId = (id: unknown): id is number =>
  typeof id === 'number' && Number.isInteger(id) && id > 0;

/**
 * 把失败时后端已落库的助手消息 ID 补到本轮本地助手气泡上。
 * 只处理匹配 requestId 且尚未落库的助手消息；无有效 ID 或无匹配消息时返回 null。
 */
export function attachSavedAssistantId<T extends RewriteMessage>(
  messages: readonly T[],
  requestId: string,
  assistantMessageId: number | null | undefined
): T[] | null {
  if (!isPersistedMessageId(assistantMessageId)) return null;
  const index = messages.findIndex(
    (item) => item.role === 'assistant' && item.requestId === requestId && !isPersistedMessageId(item.id)
  );
  if (index < 0) return null;
  return messages.map((item, i) => (i === index ? { ...item, id: assistantMessageId } : item));
}

/**
 * 把失败前已落库的用户消息 ID 补到本轮本地用户气泡上。
 * 只处理匹配 localId 且尚未落库的用户消息；无有效 ID 或无匹配消息时返回 null。
 */
export function attachSavedUserId<T extends RewriteMessage>(
  messages: readonly T[],
  localId: string | undefined,
  userMessageId: number | null | undefined
): T[] | null {
  if (!isPersistedMessageId(userMessageId)) return null;
  const index = messages.findIndex(
    (item) => item.role === 'user' && item.localId === localId && !isPersistedMessageId(item.id)
  );
  if (index < 0) return null;
  return messages.map((item, i) => (i === index ? { ...item, id: userMessageId } : item));
}

/**
 * 定位尚未落库的一键重试：找到失败助手消息及其之前的用户消息。
 * 只在标识存在时按 localId / 有效 id / requestId 匹配，避免两个本地消息 id 同为 undefined 时误命中，
 * 从而跳过当前轮、错发更早的历史问题或找不到用户消息。
 * 返回本次原用户内容（含文件标记），以及移除失败用户副本与错误助手气泡后的历史。
 */
export function resolveLocalRetryTurn<T extends RewriteMessage>(
  messages: readonly T[],
  failed: RetryLocalTarget
): { userContent: string; messages: T[]; userMessageId?: number } | null {
  let assistantIndex = -1;
  if (failed.localId) {
    assistantIndex = messages.findIndex((item) => item.role === 'assistant' && item.localId === failed.localId);
  }
  if (assistantIndex < 0 && isPersistedMessageId(failed.id)) {
    assistantIndex = messages.findIndex((item) => item.role === 'assistant' && item.id === failed.id);
  }
  if (assistantIndex < 0 && failed.requestId) {
    assistantIndex = messages.findIndex((item) => item.role === 'assistant' && item.requestId === failed.requestId);
  }
  if (assistantIndex < 0) return null;

  for (let i = assistantIndex - 1; i >= 0; i -= 1) {
    const item = messages[i];
    if (item.role === 'user' && item.content?.trim()) {
      return {
        userContent: item.content.trim(),
        messages: messages.filter((_, index) => index !== i && index !== assistantIndex),
        ...(isPersistedMessageId(item.id) ? { userMessageId: item.id } : {})
      };
    }
  }
  return null;
}

/** 判断指定助手消息之后是否仍有后续对话消息。 */
export function hasFollowingMessages<T extends RewriteMessage>(
  messages: readonly T[],
  assistantMessageId: number
): boolean {
  const idx = messages.findIndex((msg) => msg.role === 'assistant' && msg.id === assistantMessageId);
  return idx >= 0 && idx < messages.length - 1;
}

/**
 * 触发助手消息重新生成：
 * - 最后一轮回复（无后续消息）直接执行；
 * - 较早回复（其后仍有消息）先交由二次确认回调，确认后再执行。
 */
export function runRegenerateWithConfirm(
  requiresConfirm: boolean,
  execute: () => void,
  confirm: (onConfirm: () => void) => void
): void {
  if (!requiresConfirm) {
    execute();
    return;
  }
  confirm(execute);
}

export function applyEditUserMessage<T extends RewriteMessage>(
  messages: T[],
  userMessageId: number,
  content: string,
  assistant: { localId: string; requestId: string; modelId?: string | null }
): T[] | null {
  const idx = messages.findIndex((msg) => msg.role === 'user' && msg.id === userMessageId);
  if (idx < 0) return null;
  const trimmed = content.trim();
  if (!trimmed) return null;
  return [
    ...messages.slice(0, idx),
    { ...messages[idx], content: trimmed },
    {
      role: 'assistant',
      content: '',
      localId: assistant.localId,
      requestId: assistant.requestId,
      ...(assistant.modelId ? { modelId: assistant.modelId } : {})
    } as T
  ];
}

export function applyRegenerateAssistant<T extends RewriteMessage>(
  messages: T[],
  assistantMessageId: number,
  assistant: { localId: string; requestId: string; modelId?: string | null }
): T[] | null {
  const idx = messages.findIndex((msg) => msg.role === 'assistant' && msg.id === assistantMessageId);
  if (idx < 0) return null;
  return [
    ...messages.slice(0, idx),
    {
      role: 'assistant',
      content: '',
      localId: assistant.localId,
      requestId: assistant.requestId,
      ...(assistant.modelId ? { modelId: assistant.modelId } : {})
    } as T
  ];
}

/** 两条文本是否指向同一份已生成内容：完全相等，或共享前 30 个字符。 */
const shareGeneratedPrefix = (left: string, right: string) => {
  const n = Math.min(30, left.length, right.length);
  return n > 0 && left.slice(0, n) === right.slice(0, n);
};

const mergeTokenCount = (
  serverValue: number | null | undefined,
  localValue: number | null | undefined
): number | null | undefined => {
  if (typeof serverValue === 'number' && Number.isSafeInteger(serverValue) && serverValue >= 0) return serverValue;
  if (typeof localValue === 'number' && Number.isSafeInteger(localValue) && localValue >= 0) return localValue;
  if (localValue !== undefined) return localValue;
  return serverValue;
};

/**
 * 从列表尾部起，把服务端已落库的 id 补到本地气泡上，不丢弃本地更早的消息。
 * 流被中途停止时，本地与落库正文长度可能不同，允许前缀相同。
 * 同时合并服务端落库的 promptTokens / completionTokens，服务端缺失时保留本地 usage。
 */
export function assignPersistedMessageIds<T extends RewriteMessage>(local: T[], server: T[]): T[] {
  const next = [...local];
  let si = server.length - 1;
  for (let li = next.length - 1; li >= 0 && si >= 0; li -= 1) {
    const loc = next[li];
    const srv = server[si];
    if (loc.role !== srv.role) {
      if (loc.role === 'assistant' && !loc.content?.trim() && !loc.reasoning?.trim()) {
        continue;
      }
      break;
    }
    const localText = loc.content?.trim() || '';
    const serverText = srv.content?.trim() || '';
    if (localText && serverText && localText !== serverText && !shareGeneratedPrefix(localText, serverText)) {
      break;
    }
    const promptTokens = mergeTokenCount(srv.promptTokens, loc.promptTokens);
    const completionTokens = mergeTokenCount(srv.completionTokens, loc.completionTokens);
    next[li] = {
      ...loc,
      id: srv.id,
      sessionId: srv.sessionId ?? loc.sessionId,
      createTime: srv.createTime ?? loc.createTime,
      reasoning: loc.reasoning ?? srv.reasoning,
      modelId: srv.modelId ?? loc.modelId,
      ...(promptTokens !== undefined ? { promptTokens } : {}),
      ...(completionTokens !== undefined ? { completionTokens } : {})
    };
    si -= 1;
  }
  return next;
}

/** 这次改写是否已经产生可提交的部分助手正文或思考。 */
export function hasRewritePartialContent<T extends RewriteMessage>(messages: T[], requestId: string): boolean {
  const assistant = [...messages].reverse().find((msg) => msg.role === 'assistant' && msg.requestId === requestId);
  return Boolean(assistant?.content?.trim() || assistant?.reasoning?.trim());
}

/**
 * 改写流结束后应展示的消息列表。
 * 若用户已点击停止，以那一刻是否已有可见的部分内容为准，忽略随后到达的增量；
 * 未点击停止时，仍按当前列表是否已有部分内容判断。
 * 当时没有部分内容必须恢复改写前历史；当时已有则保留当前列表（后端会提交这次改写）。
 */
export function resolveRewriteMessagesAfterStreamEnd<T extends RewriteMessage>(
  snapshot: T[],
  current: T[],
  requestId: string,
  options?: { hadPartialAtStop?: boolean }
): T[] {
  const hadPartial =
    typeof options?.hadPartialAtStop === 'boolean'
      ? options.hadPartialAtStop
      : hasRewritePartialContent(current, requestId);
  return hadPartial ? current : snapshot;
}

/**
 * 本地未落库消息重试是否转化为就地编辑，以及本次发送要携带的 editUserMessageId。
 * 没有会话 ID 的草稿会话无法定位服务端用户消息，不携带 editUserMessageId，按普通新消息重发。
 */
export function resolveRetryEditUserMessageId(params: {
  sessionId: string | null;
  explicitEditUserMessageId?: number;
  explicitRewrite: boolean;
  retryTurn: { userMessageId?: number } | null;
}): { retryEdit: boolean; editUserMessageId?: number } {
  const retryEdit = Boolean(params.sessionId) && !params.explicitRewrite && params.retryTurn?.userMessageId != null;
  const editUserMessageId =
    params.explicitEditUserMessageId ?? (retryEdit ? params.retryTurn?.userMessageId : undefined);
  return { retryEdit, editUserMessageId };
}

export type RewriteFailureStreamState = {
  status: 'error' | 'stopped';
  requestId: string | null;
  error: string | null;
};

export type RewriteFailureEndState<T extends RewriteMessage> = {
  messages: T[];
  stream: RewriteFailureStreamState;
  syncPersisted: boolean;
};

/**
 * 改写流失败或中止后的收尾状态：
 * - 失败：恢复改写前快照且不追加错误气泡，错误请求 ID 沿用上一次失败（没有则用本次请求 ID）；
 * - 中止：按点击停止时是否已有可见部分内容决定保留或恢复，并记录是否需要补回落库 ID。
 */
export function resolveRewriteFailureEndState<T extends RewriteMessage>(
  snapshot: T[],
  current: T[],
  params: {
    requestId: string;
    aborted: boolean;
    failureMessage: string;
    hadPartialAtStop?: boolean;
    priorErrorRequestId?: string | null;
  }
): RewriteFailureEndState<T> {
  if (params.aborted) {
    const resolved = resolveRewriteMessagesAfterStreamEnd(snapshot, current, params.requestId, {
      hadPartialAtStop: params.hadPartialAtStop
    });
    return {
      messages: resolved,
      stream: { status: 'stopped', requestId: null, error: null },
      syncPersisted: resolved !== snapshot
    };
  }
  return {
    messages: snapshot,
    stream: {
      status: 'error',
      requestId: params.priorErrorRequestId ?? params.requestId,
      error: params.failureMessage
    },
    syncPersisted: false
  };
}
