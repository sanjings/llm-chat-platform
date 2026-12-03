import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  normalizeSessionSearchKeyword,
  SESSION_SEARCH_MAX_LENGTH
} from '../src/views/chat/components/Session/sessionSearch.ts';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

test('搜索关键词会去掉首尾空格并限制长度', () => {
  assert.equal(normalizeSessionSearchKeyword('  额度用尽  '), '额度用尽');
  assert.equal(normalizeSessionSearchKeyword('   '), '');
  assert.equal(
    normalizeSessionSearchKeyword('a'.repeat(SESSION_SEARCH_MAX_LENGTH + 8)).length,
    SESSION_SEARCH_MAX_LENGTH
  );
});

test('侧边栏按标题和消息正文搜索，无结果有空态，清除后恢复原列表', () => {
  const sidebar = readSource('views/chat/components/Session/index.tsx');
  const api = readSource('services/api/session.ts');
  const backend = readFileSync(
    new URL('../../../../backend/src/modules/session/utils/session-search.ts', import.meta.url),
    'utf8'
  );

  assert.match(sidebar, /搜索会话标题或消息/);
  assert.match(sidebar, /没有找到相关会话/);
  assert.match(sidebar, /清除搜索/);
  assert.match(sidebar, /allowClear/);
  assert.match(sidebar, /keywordRef\.current/);
  assert.match(api, /\/api\/session\/list/);
  assert.match(api, /\bq:\s*params\.q\b|\.\.\.\(params\.q \? \{ q: params\.q \}/);
  assert.match(backend, /title: \{ contains:/);
  assert.match(backend, /messages: \{ some: \{ content: \{ contains:/);
  assert.match(backend, /userId/);
  assert.doesNotMatch(backend, /vector|embedding|semantic/i);
  assert.doesNotMatch(sidebar, /vector|embedding|semantic/i);
});
