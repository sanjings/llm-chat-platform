import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { applyRegenerateAssistant, attachSavedAssistantId, isPersistedMessageId } from '../src/utils/messageRewrite.ts';

const readPortal = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

type TestMessage = {
  id?: number;
  role: 'user' | 'assistant';
  content: string;
  localId?: string;
  requestId?: string;
  reasoning?: string;
};

const baseMessages = (): TestMessage[] => [
  { id: 5, role: 'user', content: '上一问', localId: '5' },
  { id: 6, role: 'assistant', content: '上一答', localId: '6' },
  { role: 'user', content: '本轮原问', localId: 'u-local' },
  { role: 'assistant', content: '', reasoning: '只输出了思考', localId: 'a-local', requestId: 'req-failed' }
];

test('已保存的失败助手 ID 只补到匹配本轮且未落库的助手气泡', () => {
  const messages = baseMessages();
  const next = attachSavedAssistantId(messages, 'req-failed', 8);
  assert.ok(next);
  assert.equal(next[2].id, undefined);
  assert.equal(next[3].id, 8);
  assert.equal(messages[3].id, undefined);
  assert.equal(attachSavedAssistantId(messages, 'other-request', 8), null);
  assert.equal(attachSavedAssistantId(messages, 'req-failed', 0), null);
  assert.equal(attachSavedAssistantId(messages, 'req-failed', 1.5), null);
  assert.equal(attachSavedAssistantId(messages, 'req-failed', undefined), null);

  const alreadyPersisted = messages.map((msg, index) => (index === 3 ? { ...msg, id: 20 } : msg));
  assert.equal(attachSavedAssistantId(alreadyPersisted, 'req-failed', 8), null);
});

test('复用失败助手 ID 时走既有重新生成路径，保留历史与本轮原问一次并移除失败思考气泡', () => {
  const withSavedId = attachSavedAssistantId(baseMessages(), 'req-failed', 8);
  assert.ok(withSavedId);
  const failed = withSavedId[3];
  assert.equal(isPersistedMessageId(failed.id), true);

  const next = applyRegenerateAssistant(withSavedId, failed.id as number, {
    localId: 'a-retry',
    requestId: 'req-retry'
  });
  assert.ok(next);
  assert.deepEqual(
    next.map((msg) => ({ id: msg.id, role: msg.role, content: msg.content })),
    [
      { id: 5, role: 'user', content: '上一问' },
      { id: 6, role: 'assistant', content: '上一答' },
      { id: undefined, role: 'user', content: '本轮原问' },
      { id: undefined, role: 'assistant', content: '' }
    ]
  );
  assert.equal(next.filter((msg) => msg.role === 'user' && msg.content === '本轮原问').length, 1);
  assert.equal(
    next.some((msg) => msg.reasoning === '只输出了思考'),
    false
  );
});

test('失败助手 ID 前后端协议与前端失败收尾链路接通', () => {
  const streamSource = readPortal('utils/stream.ts');
  const requestSource = readPortal('services/api/chat.ts');
  const storeSource = readPortal('store/chat.ts');
  const itemSource = readPortal('views/chat/components/Window/Message/Item.tsx');

  assert.match(streamSource, /assistantMessageId\?: number;/);
  assert.match(streamSource, /isPersistedMessageId\(record\.assistantMessageId\)/);
  assert.match(streamSource, /this\.assistantMessageId =[\s\S]{0,160}assistantMessageId/);
  assert.match(requestSource, /assistantMessageId\?: number \| null;/);
  assert.match(
    requestSource,
    /const assistantMessageId =[\s\S]{0,160}error instanceof ChatStreamError[\s\S]{0,160}error\.assistantMessageId/
  );
  assert.match(requestSource, /await readStream\([\s\S]*?throw new ChatRequestError[\s\S]*?assistantMessageId/m);
  assert.match(storeSource, /const savedAssistantMessageId =/);
  assert.match(
    storeSource,
    /!isRewrite &&\s*\(error instanceof ChatRequestError \|\| error instanceof ChatStreamError\)/
  );
  assert.match(storeSource, /attachSavedAssistantId\(prev,\s*requestId,\s*savedAssistantMessageId\)/);
  assert.match(storeSource, /nextMessagesBySession\[createdSessionId\] = draftMessages/);
  assert.match(itemSource, /regenerateAssistantMessageId: msg\.id/);
  assert.match(itemSource, /retryFailedLocal:/);
});
