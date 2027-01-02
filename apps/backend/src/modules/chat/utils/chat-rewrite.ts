/** 就地改写已发送消息：校验入参，并在生成成功后再改库。 */

export type ChatRewriteFields = {
  sessionId?: string;
  editUserMessageId?: number;
  regenerateAssistantMessageId?: number;
};

export type ChatRewriteIntent =
  | { type: 'edit'; sessionId: string; userMessageId: number }
  | { type: 'regenerate'; sessionId: string; assistantMessageId: number };

export type PreparedRewrite =
  | { type: 'edit'; sessionId: string; userMessageId: number; content: string; modelId?: string }
  | { type: 'regenerate'; sessionId: string; assistantMessageId: number; modelId?: string };

export class ChatRewriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChatRewriteError';
  }
}

const isPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;

/** 解析改写入参。都未传时返回 undefined，按普通发送处理。 */
export function parseChatRewrite(input: ChatRewriteFields): ChatRewriteIntent | undefined {
  const hasEdit = input.editUserMessageId != null;
  const hasRegen = input.regenerateAssistantMessageId != null;
  if (!hasEdit && !hasRegen) return undefined;
  if (hasEdit && hasRegen) {
    throw new ChatRewriteError('不能同时编辑用户消息并重新生成助手消息');
  }

  const sessionId = input.sessionId?.trim();
  if (!sessionId) {
    throw new ChatRewriteError('改写已发送消息时必须指定会话');
  }

  if (hasEdit) {
    if (!isPositiveInt(input.editUserMessageId)) {
      throw new ChatRewriteError('无效的用户消息');
    }
    return { type: 'edit', sessionId, userMessageId: input.editUserMessageId };
  }

  if (!isPositiveInt(input.regenerateAssistantMessageId)) {
    throw new ChatRewriteError('无效的助手消息');
  }
  return {
    type: 'regenerate',
    sessionId,
    assistantMessageId: input.regenerateAssistantMessageId
  };
}

export function rewriteDeleteWhere(rewrite: PreparedRewrite): {
  sessionId: string;
  id: { gt?: number; gte?: number };
} {
  if (rewrite.type === 'edit') {
    return { sessionId: rewrite.sessionId, id: { gt: rewrite.userMessageId } };
  }
  return { sessionId: rewrite.sessionId, id: { gte: rewrite.assistantMessageId } };
}
