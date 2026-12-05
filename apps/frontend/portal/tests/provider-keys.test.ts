import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { QUOTA_EXHAUSTED_MESSAGE, quotaExhaustedMessage } from '../src/utils/quotaExhausted.ts';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

test('设置页可为已接入服务商填写、更新和清除 API Key，且成功后只显示配置状态', () => {
  const source = readSource('views/settings/index.tsx');
  const apiSource = readSource('services/api/user.ts');
  assert.match(source, /模型 API Key/);
  assert.match(source, /已配置/);
  assert.match(source, /未配置/);
  assert.match(source, /requestUserProviderKeys/);
  assert.match(source, /updateUserProviderKey/);
  assert.match(source, /clearUserProviderKey/);
  assert.match(source, /Input\.Password/);
  assert.match(source, /providerKeyDrafts\[item\.provider\] \?\? ''/);
  assert.match(source, /setProviderKeyDrafts\(\{\}\)/);
  assert.doesNotMatch(source, /localStorage|sessionStorage/);
  assert.doesNotMatch(source, /console\.(log|debug|info|warn)/);
  assert.match(apiSource, /\/api\/user\/provider-keys/);
  assert.doesNotMatch(apiSource, /localStorage|sessionStorage/);
});

test('失败提示保留额度锁定原句，且不与 Key 无效混成一句', () => {
  const invalidSource = readSource('utils/invalidApiKey.ts');
  assert.ok(quotaExhaustedMessage('user').includes(QUOTA_EXHAUSTED_MESSAGE));
  assert.doesNotMatch(quotaExhaustedMessage('user'), /无效|被拒绝/);
  assert.match(invalidSource, /你配置的 API Key 无效或已被拒绝/);
  assert.match(invalidSource, /平台密钥无效或已被拒绝/);
  assert.doesNotMatch(invalidSource, /额度已用完/);
});
