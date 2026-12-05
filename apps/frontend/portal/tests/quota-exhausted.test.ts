import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  appendQuotaNotice,
  isQuotaExhausted,
  isQuotaExhaustedNotice,
  QUOTA_EXHAUSTED_CODE,
  QUOTA_EXHAUSTED_MESSAGE
} from '../src/utils/quotaExhausted.ts';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

test('能识别上游额度用尽，且不把普通 403 或密钥错误当成额度问题', () => {
  assert.equal(isQuotaExhausted({ error: { message: 'Free quota exhausted', code: 'Arrearage' } }), true);
  assert.equal(isQuotaExhausted('Insufficient Balance'), true);
  assert.equal(isQuotaExhausted({ error: { type: 'cc_quota' } }), true);
  assert.equal(isQuotaExhausted('AI 服务响应失败，请稍后重试'), false);
  assert.equal(isQuotaExhausted({ message: 'Invalid API key', response: { status: 403 } }), false);
  assert.equal(appendQuotaNotice('已经生成的正文'), `已经生成的正文\n\n${QUOTA_EXHAUSTED_MESSAGE}`);
  assert.equal(isQuotaExhaustedNotice(`已经生成的正文\n\n${QUOTA_EXHAUSTED_MESSAGE}`), true);
});

test('前后端会把额度用尽映射为明确提示，并写入对话、刷新后不会看起来像成功回复', () => {
  const streamSource = readSource('utils/stream.ts');
  const requestSource = readSource('services/api/chat.ts');
  const storeSource = readSource('store/chat.ts');
  const itemSource = readSource('views/chat/components/Window/Message/Item.tsx');

  assert.match(streamSource, /quota_exhausted/);
  assert.match(streamSource, /quotaExhaustedMessage|QUOTA_EXHAUSTED_MESSAGE/);
  assert.match(requestSource, /ChatRequestError/);
  assert.match(requestSource, /QUOTA_EXHAUSTED_CODE/);
  assert.match(requestSource, /await readStream\([\s\S]*?throw new ChatRequestError[\s\S]*?sessionId: nextSessionId/m);
  assert.match(storeSource, /appendQuotaNotice/);
  assert.match(storeSource, /onSessionCreated/);
  assert.match(
    storeSource,
    /createdSessionId[\s\S]*?streamBackendSessionIds\.get\(sessionKey\)[\s\S]*?onSessionCreated\?\.\(createdSessionId\)/m
  );
  assert.match(itemSource, /isQuotaExhaustedNotice/);
  assert.match(itemSource, /message-item--failure/);
  assert.equal(QUOTA_EXHAUSTED_CODE, 'quota_exhausted');
  assert.match(QUOTA_EXHAUSTED_MESSAGE, /额度已用完/);
  assert.doesNotMatch(QUOTA_EXHAUSTED_MESSAGE, /API Key|api key|api_key/i);
});

test('额度提示与 Key 无效提示分开，并能区分用户 Key 与平台密钥', () => {
  const streamSource = readSource('utils/stream.ts');
  const requestSource = readSource('services/api/chat.ts');
  const storeSource = readSource('store/chat.ts');
  assert.match(streamSource, /invalid_api_key/);
  assert.match(requestSource, /key-source/);
  assert.match(storeSource, /resolveChatFailureMessage/);
  assert.match(storeSource, /INVALID_API_KEY_CODE/);
  assert.doesNotMatch(QUOTA_EXHAUSTED_MESSAGE, /无效|被拒绝/);
});
