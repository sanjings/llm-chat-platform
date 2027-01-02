import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  applyEditUserMessage,
  resolveRetryEditUserMessageId,
  resolveRewriteFailureEndState,
  type RewriteMessage
} from '../src/utils/messageRewrite.ts';
import { isQuotaExhausted, QUOTA_EXHAUSTED_MESSAGE } from '../src/utils/quotaExhausted.ts';

const readPortal = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

const snapshot: RewriteMessage[] = [
  { id: 10, role: 'user', content: '第一问' },
  { id: 11, role: 'assistant', content: '第一答' },
  { id: 12, role: 'user', content: '第二问' },
  { id: 13, role: 'assistant', content: '第二答' }
];

const optimisticRewrite = () => {
  const next = applyEditUserMessage(snapshot, 10, '改写后的问题', {
    localId: 'a-rewrite',
    requestId: 'req-rewrite'
  });
  assert.ok(next);
  return next;
};

test('改写遇 403/429/普通错误时恢复快照且不追加幽灵错误气泡，并保留上一次错误请求 ID', () => {
  const quota403 = Object.assign(new Error('Request failed with status code 403: Free quota exhausted'), {
    status: 403,
    error: { message: 'Free quota exhausted', code: 'Arrearage' }
  });
  assert.equal(isQuotaExhausted(quota403), true);
  const cases: Array<{ name: string; failureMessage: string }> = [
    { name: '403 额度用尽', failureMessage: QUOTA_EXHAUSTED_MESSAGE },
    { name: '429 限流', failureMessage: '请求过于频繁或额度受限，请稍后重试。' },
    { name: '普通错误', failureMessage: 'stream broken' }
  ];

  for (const item of cases) {
    const aborted = false;
    const failureMessage = item.failureMessage;
    const current = optimisticRewrite();
    const state = resolveRewriteFailureEndState(snapshot, current, {
      requestId: 'req-rewrite',
      aborted,
      failureMessage,
      priorErrorRequestId: 'req-prior-error'
    });

    assert.equal(state.messages, snapshot, item.name);
    assert.deepEqual(state.messages, snapshot, item.name);
    assert.equal(state.messages.length, snapshot.length, item.name);
    assert.equal(
      state.messages.some((msg) => msg.requestId === 'req-rewrite' || msg.localId === 'a-rewrite'),
      false,
      item.name
    );
    assert.deepEqual(state.stream, { status: 'error', requestId: 'req-prior-error', error: failureMessage }, item.name);

    const withoutPrior = resolveRewriteFailureEndState(snapshot, optimisticRewrite(), {
      requestId: 'req-rewrite',
      aborted,
      failureMessage,
      priorErrorRequestId: null
    });
    assert.equal(withoutPrior.messages, snapshot, item.name);
    assert.deepEqual(
      withoutPrior.stream,
      { status: 'error', requestId: 'req-rewrite', error: failureMessage },
      item.name
    );
  }
});

test('改写中止时按点击停止那一刻是否已有内容决定恢复快照或保留，并给出 stopped 状态', () => {
  const current = optimisticRewrite();

  const restored = resolveRewriteFailureEndState(snapshot, current, {
    requestId: 'req-rewrite',
    aborted: true,
    failureMessage: '请求已停止',
    hadPartialAtStop: false
  });
  assert.equal(restored.messages, snapshot);
  assert.deepEqual(restored.stream, { status: 'stopped', requestId: null, error: null });
  assert.equal(restored.syncPersisted, false);

  const partial = current.map((msg) => (msg.requestId === 'req-rewrite' ? { ...msg, content: '半截新回复' } : msg));
  const kept = resolveRewriteFailureEndState(snapshot, partial, {
    requestId: 'req-rewrite',
    aborted: true,
    failureMessage: '请求已停止',
    hadPartialAtStop: true
  });
  assert.equal(kept.messages, partial);
  assert.deepEqual(kept.stream, { status: 'stopped', requestId: null, error: null });
  assert.equal(kept.syncPersisted, true);
});

test('没有会话 ID 的草稿重试不携带 editUserMessageId，已落库会话重试才转为就地编辑', () => {
  const draftRetry = resolveRetryEditUserMessageId({
    sessionId: null,
    explicitRewrite: false,
    retryTurn: { userMessageId: 12 }
  });
  assert.equal(draftRetry.retryEdit, false);
  assert.equal(draftRetry.editUserMessageId, undefined);

  const sessionRetry = resolveRetryEditUserMessageId({
    sessionId: 'session-1',
    explicitRewrite: false,
    retryTurn: { userMessageId: 12 }
  });
  assert.equal(sessionRetry.retryEdit, true);
  assert.equal(sessionRetry.editUserMessageId, 12);

  const explicitEdit = resolveRetryEditUserMessageId({
    sessionId: 'session-1',
    explicitEditUserMessageId: 7,
    explicitRewrite: true,
    retryTurn: null
  });
  assert.equal(explicitEdit.retryEdit, false);
  assert.equal(explicitEdit.editUserMessageId, 7);

  const explicitRegenerate = resolveRetryEditUserMessageId({
    sessionId: 'session-1',
    explicitRewrite: true,
    retryTurn: { userMessageId: 12 }
  });
  assert.equal(explicitRegenerate.retryEdit, false);
  assert.equal(explicitRegenerate.editUserMessageId, undefined);
});

test('改写失败收尾使用纯函数并在改写分支提前返回，阻断幽灵气泡与错误请求 ID 被覆写', () => {
  const store = readPortal('store/chat.ts');
  assert.match(store, /resolveRewriteFailureEndState\(snapshot, get\(\)\.messagesBySession\[sessionKey\]/);
  assert.match(store, /const \{ retryEdit, editUserMessageId \} = resolveRetryEditUserMessageId\(/);
  assert.match(
    store,
    /if \(rewriteFailure\.syncPersisted && sessionId\) await syncPersistedIds\(sessionId\);\s*return;\s*\}/
  );
});
