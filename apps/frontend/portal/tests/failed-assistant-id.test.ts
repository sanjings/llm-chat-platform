import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  applyRegenerateAssistant,
  attachSavedAssistantId,
  attachSavedUserId,
  isPersistedMessageId
} from '../src/utils/messageRewrite.ts';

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
  assert.match(streamSource, /userMessageId\?: number;/);
  assert.match(streamSource, /isPersistedMessageId\(record\.assistantMessageId\)/);
  assert.match(streamSource, /isPersistedMessageId\(record\.userMessageId\)/);
  assert.match(streamSource, /this\.assistantMessageId =[\s\S]{0,160}assistantMessageId/);
  assert.match(streamSource, /this\.userMessageId =[\s\S]{0,160}userMessageId/);
  assert.match(requestSource, /assistantMessageId\?: number \| null;/);
  assert.match(requestSource, /userMessageId\?: number \| null;/);
  assert.match(requestSource, /isPersistedMessageId\(body\?\.data\?\.assistantMessageId\)/);
  assert.match(requestSource, /isPersistedMessageId\(body\?\.data\?\.userMessageId\)/);
  assert.match(
    requestSource,
    /const assistantMessageId =[\s\S]{0,160}error instanceof ChatStreamError[\s\S]{0,160}error\.assistantMessageId/
  );
  assert.match(
    requestSource,
    /const userMessageId =[\s\S]{0,160}error instanceof ChatStreamError[\s\S]{0,160}error\.userMessageId/
  );
  assert.match(requestSource, /await readStream\([\s\S]*?throw new ChatRequestError[\s\S]*?assistantMessageId/m);
  assert.match(storeSource, /const savedAssistantMessageId =/);
  assert.match(
    storeSource,
    /!isRewrite &&\s*\(error instanceof ChatRequestError \|\| error instanceof ChatStreamError\)/
  );
  assert.match(storeSource, /attachSavedAssistantId\(prev,\s*requestId,\s*savedAssistantMessageId\)/);
  assert.match(storeSource, /attachSavedUserId\(prev,\s*userLocalId,\s*savedUserMessageId\)/);
  assert.match(storeSource, /nextMessagesBySession\[createdSessionId\] = draftMessages/);
  assert.match(itemSource, /regenerateAssistantMessageId: msg\.id/);
  assert.match(itemSource, /retryFailedLocal:/);
});

test('403/429 失败生成的本地用户气泡补回落库 ID，一键重试/换线重试走 edit 或 regenerate 覆盖而不重复插入用户消息', () => {
  const messages: TestMessage[] = [
    { id: 5, role: 'user' as const, content: '上一问', localId: '5' },
    { id: 6, role: 'assistant' as const, content: '上一答', localId: '6' },
    { role: 'user' as const, content: '本轮原问', localId: 'u-local' },
    {
      role: 'assistant' as const,
      content: '请求过于频繁或额度受限，请稍后重试。',
      localId: 'a-local',
      requestId: 'r-failed'
    }
  ];
  const withUser = attachSavedUserId(messages, 'u-local', 31);
  assert.ok(withUser);
  assert.equal(withUser[2].id, 31);
  assert.equal(withUser[1].id, 6);
  assert.equal(messages[2].id, undefined);
  assert.equal(attachSavedUserId(messages, 'other-local', 31), null);
  assert.equal(attachSavedUserId(messages, 'u-local', 0), null);
  assert.equal(attachSavedUserId(messages, 'u-local', undefined), null);

  const alreadyPersisted = messages.map((item, index) => (index === 2 ? { ...item, id: 40 } : item));
  assert.equal(attachSavedUserId(alreadyPersisted, 'u-local', 31), null);

  const storeSource = readPortal('store/chat.ts');
  const backendService = readFileSync(
    new URL('../../../../backend/src/modules/chat/services/chat.services.ts', import.meta.url),
    'utf8'
  );
  const backendController = readFileSync(
    new URL('../../../../backend/src/modules/chat/controllers/chat.controller.ts', import.meta.url),
    'utf8'
  );
  const streamEvents = readFileSync(
    new URL('../../../../backend/src/modules/chat/utils/chat-stream-events.ts', import.meta.url),
    'utf8'
  );

  // 前端：重试时把已落库用户消息转成 editUserMessageId 覆盖，无本地 id 时不重复建用户消息
  const rewriteUtilSource = readPortal('utils/messageRewrite.ts');
  assert.match(storeSource, /resolveLocalRetryTurn\(currentMessages, options\.retryFailedLocal\)/);
  assert.match(storeSource, /const \{ retryEdit, editUserMessageId \} = resolveRetryEditUserMessageId\(/);
  assert.match(rewriteUtilSource, /Boolean\(params\.sessionId\) && !params\.explicitRewrite/);
  assert.match(
    rewriteUtilSource,
    /params\.explicitEditUserMessageId \?\? \(retryEdit \? params\.retryTurn\?\.userMessageId : undefined\)/
  );
  assert.match(storeSource, /editUserMessageId: isRewrite \? editUserMessageId : undefined/);
  assert.match(storeSource, /const snapshot =[\s\S]{0,120}isRewrite \? currentMessages/);
  assert.match(rewriteUtilSource, /requestId: params\.priorErrorRequestId \?\? params\.requestId/);

  // 后端：普通发送在开流失败时把已落库的用户/助手消息 ID 回传，控制器在 JSON 与 SSE 错误里透出
  assert.match(backendService, /attachPersistedMessageIds\(withSessionId\(enriched, realSessionId\)/);
  assert.match(backendService, /userMessageId: typeof msg\.id === 'number' \? msg\.id : undefined/);
  assert.match(backendService, /assistantMessageId: savedAssistantMessageId/);
  assert.match(backendController, /persistedMessageIdOf\(error, 'userMessageId'\)/);
  assert.match(backendController, /persistedMessageIdOf\(error, 'assistantMessageId'\)/);
  assert.match(
    backendController,
    /writeErrorEvent\(failure\.code, failure\.message, saveResult\.assistantMessageId, userMessageId\)/
  );
  assert.match(streamEvents, /userMessageId\?: number;/);
});
