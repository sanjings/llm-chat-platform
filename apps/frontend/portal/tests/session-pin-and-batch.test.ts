import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  areAllLoadedSelected,
  includesActiveSession,
  isSessionPinned,
  pruneSelectedSessionIds,
  splitPinnedSessions,
  toggleSelectAllLoaded,
  toggleSessionSelection
} from '../src/views/chat/components/Session/sessionManagement.ts';

const readPortal = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

const readBackend = (relativePath: string) =>
  readFileSync(new URL(`../../../../backend/src/${relativePath}`, import.meta.url), 'utf8');

test('置顶分组拆分严格保留服务端返回的组内顺序', () => {
  const list = [
    { id: 'p2', pinnedAt: '2026-12-10T10:00:00.000Z' },
    { id: 'p1', pinnedAt: '2026-12-09T10:00:00.000Z' },
    { id: 'n2', pinnedAt: null },
    { id: 'n1', pinnedAt: undefined }
  ];

  assert.equal(isSessionPinned(list[0]), true);
  assert.equal(isSessionPinned(list[2]), false);
  assert.equal(isSessionPinned({ pinnedAt: '   ' }), false);

  const { pinned, unpinned } = splitPinnedSessions(list);
  assert.deepEqual(
    pinned.map((item) => item.id),
    ['p2', 'p1']
  );
  assert.deepEqual(
    unpinned.map((item) => item.id),
    ['n2', 'n1']
  );
});

test('批量管理支持单项勾选、取消单项、全选当前已加载项与取消全选', () => {
  const loadedIds = ['s1', 's2', 's3'];

  let selected = toggleSessionSelection([], 's1');
  assert.deepEqual(selected, ['s1']);
  selected = toggleSessionSelection(selected, 's2');
  assert.deepEqual(selected, ['s1', 's2']);
  assert.equal(areAllLoadedSelected(selected, loadedIds), false);

  // 取消单项
  selected = toggleSessionSelection(selected, 's1');
  assert.deepEqual(selected, ['s2']);

  // 全选当前已加载项
  selected = toggleSelectAllLoaded(selected, loadedIds);
  assert.deepEqual(selected, ['s1', 's2', 's3']);
  assert.equal(areAllLoadedSelected(selected, loadedIds), true);

  // 再次点击取消全选
  selected = toggleSelectAllLoaded(selected, loadedIds);
  assert.deepEqual(selected, []);
  assert.equal(areAllLoadedSelected(selected, loadedIds), false);
});

test('列表刷新后裁剪失效勾选，并准确判断是否包含当前打开会话', () => {
  assert.deepEqual(pruneSelectedSessionIds(['s1', 's2', 's9'], ['s2', 's3']), ['s2']);
  assert.deepEqual(pruneSelectedSessionIds(['s1'], []), []);
  assert.equal(includesActiveSession(['s1', 's2'], 's2'), true);
  assert.equal(includesActiveSession(['s1', 's2'], 's3'), false);
  assert.equal(includesActiveSession(['s1', 's2'], null), false);
});

test('侧栏与后端均按约定接入会话置顶、批量清理与归属权校验', () => {
  const sidebar = readPortal('views/chat/components/Session/index.tsx');
  const api = readPortal('services/api/session.ts');
  const controller = readBackend('modules/session/controllers/session.controller.ts');
  const service = readBackend('modules/session/services/session.service.ts');

  // 前端侧栏支持置顶、批量管理、全选当前、二次确认与删除当前会话切回新对话
  assert.match(sidebar, /已置顶/);
  assert.match(sidebar, /置顶会话/);
  assert.match(sidebar, /取消置顶/);
  assert.match(sidebar, /批量管理/);
  assert.match(sidebar, /全选当前/);
  assert.match(sidebar, /取消全选/);
  assert.match(sidebar, /平滑切回空白新对话/);
  assert.match(sidebar, /requestSessionPin/);
  assert.match(sidebar, /requestBatchDeleteSessions/);
  assert.match(sidebar, /onCreateSession\(\)/);
  assert.match(sidebar, /navigate\('\/chat', \{ replace: true \}\)/);

  // 前端 API 与后端路由保持一致
  assert.match(api, /\/api\/session\/\$\{encodeURIComponent\(id\)\}\/pin/);
  assert.match(api, /\/api\/session\/batch-delete/);
  assert.match(controller, /@Put\(':id\/pin'\)/);
  assert.match(controller, /@Post\('batch-delete'\)/);

  // 后端严格校验归属权，拒绝他人会话
  assert.match(service, /orderBy: \[\{ pinnedAt: 'desc' \}, \{ createTime: 'desc' \}, \{ id: 'desc' \}\]/);
  assert.match(service, /found\.some\(\(row\) => row\.userId !== userId\)/);
  assert.match(service, /ForbiddenException/);
});
