import {
  SHARE_SNAPSHOT_MAX_BYTES,
  SHARE_SNAPSHOT_MAX_MESSAGES,
  parseShareSnapshot,
  serializeShareSnapshot,
  toShareSnapshotMessages
} from './share-snapshot';

const baseRow = {
  role: 'USER',
  content: '普通问题',
  reasoning: null,
  modelId: null,
  createTime: new Date('2026-01-02T00:00:00.000Z')
};

describe('share snapshot whitelist', () => {
  it('keeps only role/content/reasoning/modelId/createTime and strips file protocol raw text', () => {
    const messages = toShareSnapshotMessages([
      {
        ...baseRow,
        content: '看下<<<FILE name="server-error.log" size="99" lines="3">>>\nsecret raw log\n<<<END FILE>>>',
        // 模拟数据库行携带额外字段（如 userId、phone、systemPrompt），不得进入快照
        ...({ userId: 'user-1', phone: '13800000000', systemPrompt: '私有指令' } as object)
      },
      {
        role: 'ASSISTANT',
        content: '已定位',
        reasoning: '先分析日志',
        modelId: 'qwen3.8-flash',
        createTime: new Date('2026-01-02T00:01:00.000Z')
      },
      { ...baseRow, role: 'SYSTEM', content: '系统提示不应出现' }
    ]);

    expect(messages).toEqual([
      {
        role: 'user',
        content: '看下[文件：server-error.log]',
        reasoning: null,
        modelId: null,
        createTime: '2026-01-02T00:00:00.000Z'
      },
      {
        role: 'assistant',
        content: '已定位',
        reasoning: '先分析日志',
        modelId: 'qwen3.8-flash',
        createTime: '2026-01-02T00:01:00.000Z'
      }
    ]);
    for (const message of messages) {
      expect(Object.keys(message).sort()).toEqual(['content', 'createTime', 'modelId', 'reasoning', 'role']);
    }
    const serialized = serializeShareSnapshot(messages);
    expect(serialized).not.toContain('secret raw log');
    expect(serialized).not.toContain('<<<FILE');
    expect(serialized).not.toContain('user-1');
    expect(serialized).not.toContain('13800000000');
    expect(serialized).not.toContain('系统提示不应出现');
  });

  it('round-trips through serialize and parse while re-sanitizing stored content', () => {
    const messages = toShareSnapshotMessages([
      { ...baseRow, role: 'ASSISTANT', content: '回答', reasoning: '思考', modelId: 'deepseek-flash' }
    ]);
    expect(parseShareSnapshot(serializeShareSnapshot(messages))).toEqual(messages);

    const tampered = JSON.stringify({
      messages: [
        {
          role: 'user',
          content: '<<<FILE name="a.ts" size="1" lines="1">>>\nraw\n<<<END FILE>>> 正文',
          reasoning: null,
          modelId: null,
          createTime: '2026-01-02T00:00:00.000Z',
          promptTokens: 12,
          userId: 'leak'
        }
      ]
    });
    const parsed = parseShareSnapshot(tampered);
    expect(parsed).toEqual([
      {
        role: 'user',
        content: '[文件：a.ts] 正文',
        reasoning: null,
        modelId: null,
        createTime: '2026-01-02T00:00:00.000Z'
      }
    ]);
    expect(JSON.stringify(parsed)).not.toContain('raw');
    expect(JSON.stringify(parsed)).not.toContain('userId');
    expect(JSON.stringify(parsed)).not.toContain('promptTokens');
  });

  it('accepts a bare message array as well as the versioned object', () => {
    const raw = JSON.stringify([
      { role: 'user', content: '你好', reasoning: null, modelId: null, createTime: '2026-01-02T00:00:00.000Z' }
    ]);
    expect(parseShareSnapshot(raw)).toEqual([
      { role: 'user', content: '你好', reasoning: null, modelId: null, createTime: '2026-01-02T00:00:00.000Z' }
    ]);
  });

  it('rejects oversized, malformed, or over-count snapshots', () => {
    expect(parseShareSnapshot('not json')).toBeNull();
    expect(parseShareSnapshot('')).toBeNull();
    expect(parseShareSnapshot(JSON.stringify({ messages: 'bad' }))).toBeNull();
    expect(parseShareSnapshot(JSON.stringify({ messages: [{ role: 'system', content: 'x' }] }))).toBeNull();

    const tooMany = Array.from({ length: SHARE_SNAPSHOT_MAX_MESSAGES + 1 }, () => ({
      role: 'user',
      content: 'x',
      reasoning: null,
      modelId: null,
      createTime: null
    }));
    expect(parseShareSnapshot(JSON.stringify({ messages: tooMany }))).toBeNull();

    const oversized = 'a'.repeat(SHARE_SNAPSHOT_MAX_BYTES + 1);
    expect(parseShareSnapshot(oversized)).toBeNull();
  });
});
