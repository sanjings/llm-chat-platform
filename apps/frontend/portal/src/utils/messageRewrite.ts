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
};

export const REGENERATE_EARLIER_CONFIRM_CONTENT = '重新生成该条回复将删除其后的所有对话内容，是否继续？';

export const isPersistedMessageId = (id: unknown): id is number =>
  typeof id === 'number' && Number.isInteger(id) && id > 0;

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
  assistant: { localId: string; requestId: string }
): T[] | null {
  const idx = messages.findIndex((msg) => msg.role === 'user' && msg.id === userMessageId);
  if (idx < 0) return null;
  const trimmed = content.trim();
  if (!trimmed) return null;
  return [
    ...messages.slice(0, idx),
    { ...messages[idx], content: trimmed },
    { role: 'assistant', content: '', localId: assistant.localId, requestId: assistant.requestId } as T
  ];
}

export function applyRegenerateAssistant<T extends RewriteMessage>(
  messages: T[],
  assistantMessageId: number,
  assistant: { localId: string; requestId: string }
): T[] | null {
  const idx = messages.findIndex((msg) => msg.role === 'assistant' && msg.id === assistantMessageId);
  if (idx < 0) return null;
  return [
    ...messages.slice(0, idx),
    {
      role: 'assistant',
      content: '',
      localId: assistant.localId,
      requestId: assistant.requestId
    } as T
  ];
}

/** 两条文本是否指向同一份已生成内容：完全相等，或共享前 30 个字符。 */
const shareGeneratedPrefix = (left: string, right: string) => {
  const n = Math.min(30, left.length, right.length);
  return n > 0 && left.slice(0, n) === right.slice(0, n);
};

/**
 * 从列表尾部起，把服务端已落库的 id 补到本地气泡上，不丢弃本地更早的消息。
 * 流被中途停止时，本地与落库正文长度可能不同，允许前缀相同。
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
    next[li] = {
      ...loc,
      id: srv.id,
      sessionId: srv.sessionId ?? loc.sessionId,
      createTime: srv.createTime ?? loc.createTime,
      reasoning: loc.reasoning ?? srv.reasoning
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
