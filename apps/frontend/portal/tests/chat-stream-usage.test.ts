import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignPersistedMessageIds } from '../src/utils/messageRewrite.ts';
import { readStream, readStreamUsage, type StreamTextDelta, type StreamUsage } from '../src/utils/stream.ts';

const encoder = new TextEncoder();

const readerOf = (chunks: string[]) => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    }
  });
  return stream.getReader();
};

const dataFrame = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;

test('readStreamUsage 只接受非负整数对且总量大于 0 的 usage', () => {
  assert.deepEqual(readStreamUsage({ usage: { prompt_tokens: 12, completion_tokens: 34 } }), {
    promptTokens: 12,
    completionTokens: 34
  });
  assert.deepEqual(readStreamUsage({ usage: { prompt_tokens: 0, completion_tokens: 5 } }), {
    promptTokens: 0,
    completionTokens: 5
  });
  for (const payload of [
    {},
    { usage: null },
    { usage: [] },
    { usage: { prompt_tokens: 0, completion_tokens: 0 } },
    { usage: { prompt_tokens: -1, completion_tokens: 3 } },
    { usage: { prompt_tokens: 3, completion_tokens: 'bad' } },
    { usage: { prompt_tokens: 1.5, completion_tokens: 2 } },
    { usage: { prompt_tokens: 1 } }
  ]) {
    assert.equal(readStreamUsage(payload as Record<string, unknown>), undefined);
  }
});

test('readStream 解析正文、思考与尾帧 usage，并通过回调和返回值透传', async () => {
  const deltas: StreamTextDelta[] = [];
  const usages: StreamUsage[] = [];
  const reader = readerOf([
    dataFrame({ choices: [{ delta: { reasoning_content: '先思考' } }] }),
    dataFrame({ choices: [{ delta: { content: '你好' } }] }),
    'data: {"choices":[{"delta":{"content":"，世界"}}],"usage":{"prompt_tokens":10,"completion_tokens":20}}\n\n',
    dataFrame({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 34 } }),
    'data: [DONE]\n\n'
  ]);

  const result = await readStream(reader, (delta) => deltas.push(delta), { onUsage: (usage) => usages.push(usage) });

  assert.equal(deltas.map((delta) => delta.reasoning).join(''), '先思考');
  assert.equal(deltas.map((delta) => delta.content).join(''), '你好，世界');
  assert.deepEqual(usages, [
    { promptTokens: 10, completionTokens: 20 },
    { promptTokens: 12, completionTokens: 34 }
  ]);
  assert.deepEqual(result, { promptTokens: 12, completionTokens: 34 });
});

test('无 usage、非法 usage 与全零 usage 静默降级，不阻断正文也不伪造用量', async () => {
  const deltas: StreamTextDelta[] = [];
  const usages: StreamUsage[] = [];
  const reader = readerOf([
    dataFrame({ choices: [{ delta: { content: '正文' } }] }),
    dataFrame({ usage: { prompt_tokens: -1, completion_tokens: 'bad' } }),
    dataFrame({ usage: { prompt_tokens: 0, completion_tokens: 0 } }),
    dataFrame({ choices: [{ delta: { content: '继续' } }] })
  ]);

  const result = await readStream(reader, (delta) => deltas.push(delta), { onUsage: (usage) => usages.push(usage) });

  assert.equal(deltas.map((delta) => delta.content).join(''), '正文继续');
  assert.equal(usages.length, 0);
  assert.equal(result, undefined);
});

type TestMessage = {
  id?: number;
  role: string;
  content: string;
  sessionId?: string;
  localId?: string;
  requestId?: string;
  modelId?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
};

test('assignPersistedMessageIds 从服务端合并 usage，服务端缺失时保留本地用量且不伪造 0', () => {
  const local: TestMessage[] = [
    { id: 1, role: 'assistant', content: '旧回答', modelId: 'qwen3.7-plus' },
    { role: 'assistant', content: '新回答', localId: 'a-new', requestId: 'r-new', modelId: 'deepseek-v4-pro' }
  ];
  const server: TestMessage[] = [
    { id: 1, role: 'assistant', content: '旧回答', promptTokens: 12, completionTokens: 34 },
    { id: 2, role: 'assistant', content: '新回答', modelId: 'deepseek-v4-pro' }
  ];
  const merged = assignPersistedMessageIds(local, server);
  assert.equal(merged[0].promptTokens, 12);
  assert.equal(merged[0].completionTokens, 34);
  assert.equal(merged[1].id, 2);
  assert.equal(Object.prototype.hasOwnProperty.call(merged[1], 'promptTokens'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(merged[1], 'completionTokens'), false);

  const localWithUsage: TestMessage[] = [
    { role: 'assistant', content: '新回答', localId: 'a2', requestId: 'r2', promptTokens: 5, completionTokens: 7 }
  ];
  const serverMissingUsage: TestMessage[] = [{ id: 9, role: 'assistant', content: '新回答', promptTokens: null }];
  const keptLocal = assignPersistedMessageIds(localWithUsage, serverMissingUsage);
  assert.equal(keptLocal[0].id, 9);
  assert.equal(keptLocal[0].promptTokens, 5);
  assert.equal(keptLocal[0].completionTokens, 7);

  const serverWithUsage: TestMessage[] = [
    { id: 10, role: 'assistant', content: '新回答', promptTokens: 20, completionTokens: 8 }
  ];
  const overridden = assignPersistedMessageIds(localWithUsage, serverWithUsage);
  assert.equal(overridden[0].id, 10);
  assert.equal(overridden[0].promptTokens, 20);
  assert.equal(overridden[0].completionTokens, 8);
});
