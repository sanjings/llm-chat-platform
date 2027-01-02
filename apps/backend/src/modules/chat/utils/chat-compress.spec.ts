import {
  COMPRESS_INPUT_MAX_CHARS,
  COMPRESS_SUMMARY_MAX_CHARS,
  buildCompressPromptMessages,
  buildCompressTranscript,
  extractCompressSummary,
  resolveCompressAnchorId,
  takeMessagesToCompress
} from './chat-compress';

describe('chat compress helpers', () => {
  it('resolves the anchor as messages[len - 5] and requires at least 6 messages', () => {
    expect(resolveCompressAnchorId([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }])).toBeNull();
    expect(resolveCompressAnchorId([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }])).toBe(2);
    expect(resolveCompressAnchorId([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }, { id: 7 }])).toBe(
      3
    );
  });

  it('takes only messages after the old anchor and up to the new anchor', () => {
    const messages = [
      { id: 1, role: 'USER', content: 'a' },
      { id: 2, role: 'ASSISTANT', content: 'b' },
      { id: 3, role: 'USER', content: 'c' },
      { id: 4, role: 'ASSISTANT', content: 'd' }
    ];
    expect(takeMessagesToCompress(messages, null, 3).map((item) => item.id)).toEqual([1, 2, 3]);
    expect(takeMessagesToCompress(messages, 2, 4).map((item) => item.id)).toEqual([3, 4]);
  });

  it('strips file blocks to filename summaries and merges the old summary', () => {
    const transcript = buildCompressTranscript({
      oldSummary: '旧摘要提到 a.ts',
      messages: [
        {
          id: 1,
          role: 'USER',
          content: '帮我看看<<<FILE name="server-error.log" size="99" lines="3">>>\n关键日志原文\n<<<END FILE>>>'
        },
        { id: 2, role: 'ASSISTANT', content: '已定位到超时原因' }
      ]
    });

    expect(transcript).toContain('已有早期对话摘要：\n旧摘要提到 a.ts');
    expect(transcript).toContain('用户：帮我看看[文件：server-error.log]');
    expect(transcript).toContain('助手：已定位到超时原因');
    expect(transcript).not.toContain('关键日志原文');
    expect(transcript).not.toContain('<<<FILE');
  });

  it('strips unclosed file headers and raw tails', () => {
    const transcript = buildCompressTranscript({
      oldSummary: null,
      messages: [{ id: 1, role: 'USER', content: '正文\n<<<FILE name="broken.ts" size="1">>>\nconst secret = 1;' }]
    });

    expect(transcript).toContain('正文');
    expect(transcript).toContain('[文件：broken.ts]');
    expect(transcript).not.toContain('const secret');
    expect(transcript).not.toContain('<<<FILE');
  });

  it('caps the transcript at 40000 characters and keeps the newest messages', () => {
    const messages = [
      { id: 1, role: 'USER', content: '最早'.repeat(20000) },
      { id: 2, role: 'ASSISTANT', content: '最新消息'.repeat(500) }
    ];
    const transcript = buildCompressTranscript({ oldSummary: null, messages });

    expect(transcript.length).toBeLessThanOrEqual(COMPRESS_INPUT_MAX_CHARS);
    expect(transcript).toContain('需要整理的新增对话：');
    expect(transcript).toContain('最新消息');
    expect(transcript).not.toContain('最早'.repeat(20000));
  });

  it('builds system + user prompt messages', () => {
    const messages = buildCompressPromptMessages('转写后的对话');
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe('system');
    expect(messages[0].content.length).toBeGreaterThan(10);
    expect(messages[1]).toEqual({ role: 'user', content: '转写后的对话' });
  });

  it('extracts only message.content, trims it, and truncates to 4000 characters', () => {
    expect(
      extractCompressSummary({
        choices: [{ message: { content: '  摘要  ', reasoning_content: '不要使用' } }]
      })
    ).toBe('摘要');
    expect(extractCompressSummary({ choices: [{ message: { content: '   ' } }] })).toBeNull();
    expect(extractCompressSummary({ choices: [{ message: { reasoning_content: '只有思考' } }] })).toBeNull();
    expect(extractCompressSummary({ choices: [] })).toBeNull();
    expect(extractCompressSummary(null)).toBeNull();
    expect(extractCompressSummary({ choices: [{ message: { content: 123 } }] })).toBeNull();

    const long = extractCompressSummary({ choices: [{ message: { content: '摘'.repeat(4500) } }] });
    expect(long).toHaveLength(COMPRESS_SUMMARY_MAX_CHARS);
  });
});
