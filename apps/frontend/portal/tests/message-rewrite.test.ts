import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  applyEditUserMessage,
  applyRegenerateAssistant,
  assignPersistedMessageIds,
  hasFollowingMessages,
  hasRewritePartialContent,
  isPersistedMessageId,
  REGENERATE_EARLIER_CONFIRM_CONTENT,
  resolveRewriteMessagesAfterStreamEnd,
  runRegenerateWithConfirm
} from '../src/utils/messageRewrite.ts';

const readPortal = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

const readBackend = (relativePath: string) =>
  readFileSync(new URL(`../../../../backend/src/${relativePath}`, import.meta.url), 'utf8');

const history: Array<{
  id?: number;
  role: string;
  content: string;
  sessionId?: string;
  localId?: string;
  requestId?: string;
}> = [
  { id: 10, role: 'user', content: '第一问', sessionId: 's1' },
  { id: 11, role: 'assistant', content: '第一答', sessionId: 's1' },
  { id: 12, role: 'user', content: '第二问', sessionId: 's1' },
  { id: 13, role: 'assistant', content: '第二答', sessionId: 's1' }
];

test('只有已落库的正整数 id 才能作为改写入口', () => {
  assert.equal(isPersistedMessageId(12), true);
  assert.equal(isPersistedMessageId(0), false);
  assert.equal(isPersistedMessageId('12'), false);
  assert.equal(isPersistedMessageId(undefined), false);
});

test('编辑用户消息会改写该条并截掉其后的所有消息，再放入生成中的助手占位', () => {
  const next = applyEditUserMessage(history, 10, '  改写后的第一问  ', { localId: 'a1', requestId: 'r1' });
  assert.ok(next);
  assert.equal(next.length, 2);
  assert.equal(next[0].content, '改写后的第一问');
  assert.equal(next[0].id, 10);
  assert.equal(next[1].role, 'assistant');
  assert.equal(next[1].content, '');
  assert.equal(next[1].requestId, 'r1');
  assert.equal(applyEditUserMessage(history, 99, '改写', { localId: 'a1', requestId: 'r1' }), null);
  assert.equal(applyEditUserMessage(history, 10, '   ', { localId: 'a1', requestId: 'r1' }), null);
});

test('重新生成助手消息只从该条起替换，更早历史保持不变', () => {
  const next = applyRegenerateAssistant(history, 11, { localId: 'a2', requestId: 'r2' });
  assert.ok(next);
  assert.equal(next.length, 2);
  assert.equal(next[0].id, 10);
  assert.equal(next[0].content, '第一问');
  assert.equal(next[1].role, 'assistant');
  assert.equal(next[1].content, '');
  assert.equal(next[1].requestId, 'r2');
});

test('成功后从列表尾部补回服务端 id，不丢弃本地更早的消息', () => {
  const local = [
    { role: 'user', content: '更早的本地消息' },
    { id: 12, role: 'user', content: '第二问', sessionId: 's1' },
    { role: 'assistant', content: '新的第二答', localId: 'tmp', requestId: 'r3' }
  ];
  const server = [
    { id: 12, role: 'user', content: '第二问', sessionId: 's1', createTime: 't1' },
    { id: 20, role: 'assistant', content: '新的第二答', sessionId: 's1', createTime: 't2' }
  ];
  const merged = assignPersistedMessageIds(local, server);
  assert.equal(merged[0].id, undefined);
  assert.equal(merged[1].id, 12);
  assert.equal(merged[2].id, 20);
  assert.equal(merged[2].sessionId, 's1');
});

type TestRewriteMessage = {
  id?: number;
  role: string;
  content: string;
  sessionId?: string;
  localId?: string;
  requestId?: string;
  modelId?: string | null;
};

test('补回服务端消息 ID 时保留或采用 modelId，不丢失本地占位气泡的模型标识', () => {
  const local: TestRewriteMessage[] = [
    { id: 10, role: 'user', content: '旧问题', modelId: null },
    { id: 11, role: 'assistant', content: '旧回答', modelId: 'qwen3.7-plus' },
    { role: 'user', content: '新问题' },
    { role: 'assistant', content: '新回答', localId: 'a-new', requestId: 'r-new', modelId: 'deepseek-v4-pro' }
  ];
  const server: TestRewriteMessage[] = [
    { id: 10, role: 'user', content: '旧问题' },
    { id: 11, role: 'assistant', content: '旧回答', modelId: 'qwen3.7-plus' },
    { id: 12, role: 'user', content: '新问题' },
    { id: 20, role: 'assistant', content: '新回答', modelId: null }
  ];
  const merged = assignPersistedMessageIds(local, server);
  assert.equal(merged[1].modelId, 'qwen3.7-plus');
  assert.equal(merged[1].id, 11);
  assert.equal(merged[3].id, 20);
  assert.equal(merged[3].modelId, 'deepseek-v4-pro');

  const withServerModel: TestRewriteMessage[] = server.map((item, index) =>
    index === 3 ? { ...item, modelId: 'deepseek-v4-pro' } : item
  );
  const merged2 = assignPersistedMessageIds(local, withServerModel);
  assert.equal(merged2[3].modelId, 'deepseek-v4-pro');
  assert.notEqual(merged2[1].modelId, 'deepseek-v4-pro');
});

test('同会话切模型时本地占位气泡写入新模型标识，不改写旧消息的 modelId；草稿回调使用 handleSessionCreated', () => {
  const storeSource = readPortal('store/chat.ts');
  const windowSource = readPortal('views/chat/components/Window/index.tsx');

  assert.match(storeSource, /localId: assistantLocalId,\s*requestId,\s*\.\.\.\(modelId \? \{ modelId \} : \{\}\)/);
  assert.match(
    storeSource,
    /role: 'assistant',\s*content: '',\s*localId: assistantLocalId,\s*requestId,\s*\.\.\.\(modelId \? \{ modelId \} : \{\}\)/
  );
  assert.match(
    storeSource,
    /content: failureMessage,\s*localId: assistantLocalId,\s*requestId,\s*\.\.\.\(modelId \? \{ modelId \} : \{\}\)/
  );
  assert.match(windowSource, /onSessionCreated=\{handleSessionCreated\}/);
  const modelIdPlaceholders = storeSource.match(/modelId \? \{ modelId \}/g) || [];
  assert.ok(modelIdPlaceholders.length >= 3);

  const oldMessage: TestRewriteMessage = {
    id: 11,
    role: 'assistant',
    content: '旧回答',
    modelId: 'qwen3.7-plus'
  };
  const local: TestRewriteMessage[] = [
    oldMessage,
    { role: 'assistant', content: '', localId: 'new', requestId: 'r', modelId: 'deepseek-v4-pro' }
  ];
  const server: TestRewriteMessage[] = [
    { id: 11, role: 'assistant', content: '旧回答', modelId: 'qwen3.7-plus' },
    { id: 20, role: 'assistant', content: '新回答', modelId: 'deepseek-v4-pro' }
  ];
  const merged = assignPersistedMessageIds(local, server);
  assert.equal(merged[0].modelId, 'qwen3.7-plus');
  assert.equal(merged[1].modelId, 'deepseek-v4-pro');
});

test('请求会带上改写字段；失败时前端恢复快照，后端生成成功前不改历史', () => {
  const api = readPortal('services/api/chat.ts');
  const store = readPortal('store/chat.ts');
  const item = readPortal('views/chat/components/Window/Message/Item.tsx');
  const service = readBackend('modules/chat/services/chat.services.ts');
  const controller = readBackend('modules/chat/controllers/chat.controller.ts');

  assert.match(api, /editUserMessageId/);
  assert.match(api, /regenerateAssistantMessageId/);
  assert.match(store, /isRewrite/);
  assert.match(store, /snapshot/);
  assert.match(store, /resolveRewriteMessagesAfterStreamEnd/);
  assert.equal((store.match(/resolveRewriteMessagesAfterStreamEnd/g) || []).length >= 2, true);
  assert.match(store, /hadPartialAtStop/);
  assert.match(store, /hasRewritePartialContent/);
  assert.match(item, /编辑/);
  assert.match(item, /重新生成/);
  assert.match(item, /正在生成/);
  assert.match(item, /编辑中/);
  assert.match(service, /commitRewrite/);
  assert.match(service, /生成失败时不改已有历史/);
  assert.match(controller, /commitRewrite/);
  assert.match(controller, /reason === 'end' \|\| reason === 'cancel'/);
  assert.doesNotMatch(item, /分支树|多版本对照/);
  assert.doesNotMatch(store, /branchTree|versionCompare/);
});

test('尚无部分内容时，改写流无论成功收尾还是中止都应恢复原历史', () => {
  const optimistic = applyEditUserMessage(history, 12, '改写后的第二问', { localId: 'a3', requestId: 'r4' });
  assert.ok(optimistic);
  assert.equal(optimistic.length, 4);
  assert.equal(optimistic[2].content, '改写后的第二问');
  assert.equal(optimistic[3].content, '');
  assert.equal(hasRewritePartialContent(optimistic, 'r4'), false);
  assert.equal(resolveRewriteMessagesAfterStreamEnd(history, optimistic, 'r4'), history);

  const withPartial = optimistic.map((msg) => (msg.requestId === 'r4' ? { ...msg, content: '半截新回复' } : msg));
  assert.equal(hasRewritePartialContent(withPartial, 'r4'), true);
  assert.equal(resolveRewriteMessagesAfterStreamEnd(history, withPartial, 'r4'), withPartial);
});

test('点击停止时没有可见部分内容，随后到达的增量也不能留下改写', () => {
  const optimistic = applyEditUserMessage(history, 12, '改写后的第二问', { localId: 'a3', requestId: 'r4' });
  assert.ok(optimistic);
  const late = optimistic.map((msg) => (msg.requestId === 'r4' ? { ...msg, content: '晚到的片段' } : msg));
  assert.equal(hasRewritePartialContent(late, 'r4'), true);
  assert.equal(resolveRewriteMessagesAfterStreamEnd(history, late, 'r4', { hadPartialAtStop: false }), history);
  assert.equal(resolveRewriteMessagesAfterStreamEnd(history, late, 'r4', { hadPartialAtStop: true }), late);
});

test('最后一轮助手回复直接重新生成；较早回复先二次确认再执行', () => {
  // 最后一轮助手消息（id=13）之后无后续消息，直接执行，不弹确认框
  assert.equal(hasFollowingMessages(history, 13), false);
  // 较早助手消息（id=11）之后仍有第二问与第二答，必须二次确认
  assert.equal(hasFollowingMessages(history, 11), true);
  // 非助手消息或不存在的消息返回 false
  assert.equal(hasFollowingMessages(history, 10), false);
  assert.equal(hasFollowingMessages(history, 999), false);

  assert.equal(REGENERATE_EARLIER_CONFIRM_CONTENT, '重新生成该条回复将删除其后的所有对话内容，是否继续？');

  let directExecutions = 0;
  let directConfirms = 0;
  runRegenerateWithConfirm(
    hasFollowingMessages(history, 13),
    () => {
      directExecutions += 1;
    },
    (onConfirm) => {
      directConfirms += 1;
      onConfirm();
    }
  );
  assert.equal(directExecutions, 1);
  assert.equal(directConfirms, 0);

  // 较早回复：取消时不执行，确认后才执行
  let earlierExecutions = 0;
  let pendingConfirm: (() => void) | null = null;
  runRegenerateWithConfirm(
    hasFollowingMessages(history, 11),
    () => {
      earlierExecutions += 1;
    },
    (onConfirm) => {
      pendingConfirm = onConfirm;
    }
  );
  assert.equal(earlierExecutions, 0);
  assert.ok(pendingConfirm);
  (pendingConfirm as () => void)();
  assert.equal(earlierExecutions, 1);

  const listSource = readPortal('views/chat/components/Window/Message/index.tsx');
  const itemSource = readPortal('views/chat/components/Window/Message/Item.tsx');
  assert.match(listSource, /hasFollowingMessages/);
  assert.match(listSource, /hasFollowing=/);
  assert.match(itemSource, /REGENERATE_EARLIER_CONFIRM_CONTENT/);
  assert.match(itemSource, /runRegenerateWithConfirm/);
  assert.match(itemSource, /Modal\.confirm/);
});
