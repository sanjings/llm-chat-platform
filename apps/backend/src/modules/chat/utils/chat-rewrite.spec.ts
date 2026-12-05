import { ChatRewriteError, parseChatRewrite, rewriteDeleteWhere } from './chat-rewrite';

describe('parseChatRewrite', () => {
  it('returns undefined when neither rewrite field is set', () => {
    expect(parseChatRewrite({ sessionId: 's1' })).toBeUndefined();
  });

  it('parses an in-place user edit', () => {
    expect(parseChatRewrite({ sessionId: 's1', editUserMessageId: 12 })).toEqual({
      type: 'edit',
      sessionId: 's1',
      userMessageId: 12
    });
  });

  it('parses an assistant regeneration', () => {
    expect(parseChatRewrite({ sessionId: 's1', regenerateAssistantMessageId: 15 })).toEqual({
      type: 'regenerate',
      sessionId: 's1',
      assistantMessageId: 15
    });
  });

  it('rejects setting both rewrite fields', () => {
    expect(() =>
      parseChatRewrite({ sessionId: 's1', editUserMessageId: 12, regenerateAssistantMessageId: 15 })
    ).toThrow(new ChatRewriteError('不能同时编辑用户消息并重新生成助手消息'));
  });

  it('requires a session id for rewrite', () => {
    expect(() => parseChatRewrite({ editUserMessageId: 12 })).toThrow(
      new ChatRewriteError('改写已发送消息时必须指定会话')
    );
    expect(() => parseChatRewrite({ sessionId: '  ', regenerateAssistantMessageId: 15 })).toThrow(
      new ChatRewriteError('改写已发送消息时必须指定会话')
    );
  });

  it('rejects non-positive ids', () => {
    expect(() => parseChatRewrite({ sessionId: 's1', editUserMessageId: 0 })).toThrow(
      new ChatRewriteError('无效的用户消息')
    );
    expect(() => parseChatRewrite({ sessionId: 's1', regenerateAssistantMessageId: 1.5 })).toThrow(
      new ChatRewriteError('无效的助手消息')
    );
  });
});

describe('rewriteDeleteWhere', () => {
  it('deletes messages after an edited user message in the same session', () => {
    expect(rewriteDeleteWhere({ type: 'edit', sessionId: 's1', userMessageId: 12, content: '改写后' })).toEqual({
      sessionId: 's1',
      id: { gt: 12 }
    });
  });

  it('deletes the regenerated assistant and later messages in the same session', () => {
    expect(rewriteDeleteWhere({ type: 'regenerate', sessionId: 's1', assistantMessageId: 15 })).toEqual({
      sessionId: 's1',
      id: { gte: 15 }
    });
  });
});
