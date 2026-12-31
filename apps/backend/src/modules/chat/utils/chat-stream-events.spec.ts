import { formatChatStreamError } from './chat-stream-events';

const parsePayload = (text: string) => {
  const dataLine = text.split('\n').find((line) => line.startsWith('data:'));
  return JSON.parse(dataLine?.replace(/^data:\s*/, '') || '{}') as Record<string, unknown>;
};

describe('formatChatStreamError', () => {
  it('keeps the existing error event shape when no failed assistant message was saved', () => {
    expect(parsePayload(formatChatStreamError('connection_closed', 'AI 服务连接中断，请稍后重试'))).toEqual({
      type: 'chat-error',
      code: 'connection_closed',
      message: 'AI 服务连接中断，请稍后重试'
    });
  });

  it('carries the saved failed assistant message id when provided', () => {
    expect(parsePayload(formatChatStreamError('connection_closed', '连接中断', 8))).toEqual({
      type: 'chat-error',
      code: 'connection_closed',
      message: '连接中断',
      assistantMessageId: 8
    });
  });
});
