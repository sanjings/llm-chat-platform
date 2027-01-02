import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildFileBlocks } from '../src/utils/fileContext.ts';
import { resolveLocalRetryTurn } from '../src/utils/messageRewrite.ts';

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

test('429 未分配 ID 的历史会话重试：定位本轮带文件问题，排除失败副本与错误', () => {
  const fileContent = buildFileBlocks([{ name: 'qa.txt', size: 5, content: 'hello', lines: 1 }]);
  const questionWithFile = `带文件\n\n${fileContent}`;
  const history: TestMessage[] = [
    { id: 10, role: 'user', content: '问题 29', localId: '10' },
    { id: 11, role: 'assistant', content: '回答 29', localId: '11' },
    { id: 12, role: 'user', content: '问题 30', localId: '12' },
    { id: 13, role: 'assistant', content: '回答 30', localId: '13' }
  ];
  const failedUser: TestMessage = { role: 'user', content: questionWithFile, localId: 'local-user' };
  const failedAssistant: TestMessage = {
    role: 'assistant',
    content: '请求过于频繁或额度受限，请稍后重试。',
    localId: 'local-assistant',
    requestId: 'req-429'
  };

  const turn = resolveLocalRetryTurn([...history, failedUser, failedAssistant], {
    localId: failedAssistant.localId,
    id: failedAssistant.id,
    requestId: failedAssistant.requestId
  });

  assert.ok(turn);
  assert.notEqual(turn.userContent, '问题 30');
  assert.equal(turn.userContent, questionWithFile);
  assert.match(turn.userContent, /<<<FILE name="qa\.txt"/);
  assert.match(turn.userContent, /hello/);
  assert.deepEqual(turn.messages, history);
  assert.equal(
    turn.messages.some((item) => item.localId === 'local-user' || item.localId === 'local-assistant'),
    false
  );
});

test('新会话首问失败（本地无 id）也能定位原问题并重发', () => {
  const messages: TestMessage[] = [
    { role: 'user', content: '首问', localId: 'u1' },
    { role: 'assistant', content: '请求过于频繁或额度受限，请稍后重试。', localId: 'a1', requestId: 'r1' }
  ];

  const turn = resolveLocalRetryTurn(messages, { localId: 'a1', requestId: 'r1' });

  assert.ok(turn);
  assert.equal(turn.userContent, '首问');
  assert.deepEqual(turn.messages, []);
});

test('缺少标识时不会因为 id 同为 undefined 误命中其他本地消息', () => {
  const messages: TestMessage[] = [
    { role: 'user', content: '问题 30', localId: 'u-history' },
    { role: 'assistant', content: '回答 30', localId: 'a-history' },
    { role: 'user', content: '带文件', localId: 'u-local' },
    { role: 'assistant', content: '限流错误', localId: 'a-local' }
  ];

  assert.equal(resolveLocalRetryTurn(messages, { id: undefined }), null);

  const turn = resolveLocalRetryTurn(messages, { localId: 'a-local' });
  assert.ok(turn);
  assert.equal(turn.userContent, '带文件');
  assert.deepEqual(
    turn.messages.map((item) => item.localId),
    ['u-history', 'a-history']
  );
});

test('已有落库 ID 的重试继续走重新生成路径，两条重试分支都携带系统提示词预设', () => {
  const item = readPortal('views/chat/components/Window/Message/Item.tsx');
  const store = readPortal('store/chat.ts');

  assert.match(item, /sessionId && isPersistedMessageId\(msg\.id\)/);
  assert.match(item, /regenerateAssistantMessageId: msg\.id/);
  assert.match(item, /retryFailedLocal: \{/);
  assert.equal((item.match(/systemPrompt \?\? undefined/g) || []).length >= 2, true);
  assert.doesNotMatch(item, /item\.id === msg\.id/);
  assert.match(store, /retryFailedLocal/);
  assert.match(store, /resolveLocalRetryTurn/);
  assert.match(store, /retryTurn \? retryTurn\.messages/);
});

test('首问失败重试成功后复用普通发送的建会话回调，自动进入新会话', () => {
  const windowSource = readPortal('views/chat/components/Window/index.tsx');
  const listSource = readPortal('views/chat/components/Window/Message/index.tsx');
  const itemSource = readPortal('views/chat/components/Window/Message/Item.tsx');
  const storeSource = readPortal('store/chat.ts');

  assert.match(windowSource, /onSessionCreated=\{handleSessionCreated\}/);
  assert.match(listSource, /onSessionCreated\?: \(sessionId: string\) => void/);
  assert.match(listSource, /onSessionCreated=\{onSessionCreated\}/);
  assert.match(itemSource, /onSessionCreated\?: \(sessionId: string\) => void/);

  const retryBody = itemSource.slice(
    itemSource.indexOf('const retry = async () => {'),
    itemSource.indexOf('const handleRegenerateClick')
  );
  assert.ok(retryBody.length > 0);
  assert.equal((retryBody.match(/onSessionCreated/g) || []).length, 2);
  assert.match(storeSource, /options\?\.onSessionCreated\?\.\(createdSessionId\)/);
});

test('仅输出思考没有正文就失败时仍显示一键重试，不显示无效的复制与重新生成', () => {
  const itemSource = readPortal('views/chat/components/Window/Message/Item.tsx');

  assert.match(
    itemSource,
    /const isFailedMessage = Boolean\(streamError && msg\.requestId && msg\.requestId === stream\?\.requestId\);/
  );
  assert.match(itemSource, /const canCopyAssistant = !isUser && !generating && Boolean\(msg\.content\?\.trim\(\)\);/);
  assert.match(itemSource, /const canRegenerate = !isUser && canRewrite && !generating && !isFailedMessage;/);

  const actionBarCondition = itemSource.match(/\{!isUser && !generating && \(([^)]*)\) \? \(/);
  assert.ok(actionBarCondition);
  assert.match(actionBarCondition[1], /canCopyAssistant/);
  assert.match(actionBarCondition[1], /canRegenerate/);
  assert.match(actionBarCondition[1], /isFailedMessage/);
  assert.match(itemSource, /aria-label="一键重试"/);
  assert.match(itemSource, /disabled=\{retryDisabled\}/);
});

test('仅思考无正文的失败轮重试只重发一次原问并剔除失败副本，不重复上下文', () => {
  const history: TestMessage[] = [
    { id: 10, role: 'user', content: '上一问', localId: '10' },
    { id: 11, role: 'assistant', content: '上一答', localId: '11' }
  ];
  const failedUser: TestMessage = { role: 'user', content: '本轮原问', localId: 'u-local' };
  const failedAssistant: TestMessage = {
    role: 'assistant',
    content: '',
    reasoning: '只输出了思考内容',
    localId: 'a-local',
    requestId: 'req-reasoning'
  };

  const turn = resolveLocalRetryTurn([...history, failedUser, failedAssistant], {
    localId: failedAssistant.localId,
    id: failedAssistant.id,
    requestId: failedAssistant.requestId
  });

  assert.ok(turn);
  assert.equal(turn.userContent, '本轮原问');
  assert.deepEqual(turn.messages, history);
  assert.equal(
    turn.messages.some((item) => item.localId === 'u-local' || item.localId === 'a-local'),
    false
  );
});
