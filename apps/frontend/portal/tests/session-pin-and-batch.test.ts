import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  areAllLoadedSelected,
  BATCH_DELETE_LIMIT_MESSAGE,
  BATCH_DELETE_MAX_SELECTION,
  BATCH_DELETE_SELECT_ALL_TRUNCATED_MESSAGE,
  includesActiveSession,
  isSessionPinned,
  pruneSelectedSessionIds,
  splitPinnedSessions,
  toggleSelectAllLoaded,
  toggleSelectAllLoadedWithLimit,
  toggleSessionSelection,
  toggleSessionSelectionWithLimit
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

test('批量清理选集对齐后端 100 条上限：达上限禁止继续勾选，全选超限时截断至前 100 条', () => {
  assert.equal(BATCH_DELETE_MAX_SELECTION, 100);
  assert.equal(BATCH_DELETE_LIMIT_MESSAGE, '单次最多清理 100 条');
  assert.match(BATCH_DELETE_SELECT_ALL_TRUNCATED_MESSAGE, /100 条/);

  const manyIds = Array.from({ length: 120 }, (_, index) => `s${index + 1}`);
  const firstHundred = manyIds.slice(0, 100);

  // 已选满 100 条时继续勾选第 101 条：禁止增加并标记 limitReached
  const blocked = toggleSessionSelectionWithLimit(firstHundred, 's101');
  assert.equal(blocked.limitReached, true);
  assert.equal(blocked.selectedIds.length, 100);
  assert.equal(blocked.selectedIds.includes('s101'), false);

  // 已选满 100 条时取消单项仍正常允许
  const unchecked = toggleSessionSelectionWithLimit(firstHundred, 's1');
  assert.equal(unchecked.limitReached, false);
  assert.equal(unchecked.selectedIds.length, 99);
  assert.equal(unchecked.selectedIds.includes('s1'), false);

  // 已加载超过 100 条时点击全选当前：只选中前 100 条并返回 truncated=true
  const selectAll = toggleSelectAllLoadedWithLimit([], manyIds);
  assert.equal(selectAll.truncated, true);
  assert.equal(selectAll.selectedIds.length, 100);
  assert.deepEqual(selectAll.selectedIds, firstHundred);
  assert.equal(areAllLoadedSelected(selectAll.selectedIds, manyIds), true);

  // 已选前 100 条后再点击全选按钮：取消全选
  const cleared = toggleSelectAllLoadedWithLimit(selectAll.selectedIds, manyIds);
  assert.equal(cleared.truncated, false);
  assert.deepEqual(cleared.selectedIds, []);

  // prune 也会兜底保证不超过 100 条
  assert.equal(pruneSelectedSessionIds(manyIds, manyIds).length, 100);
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
  assert.match(sidebar, /BATCH_DELETE_MAX_SELECTION/);
  assert.match(sidebar, /BATCH_DELETE_LIMIT_MESSAGE/);
  assert.match(sidebar, /BATCH_DELETE_SELECT_ALL_TRUNCATED_MESSAGE/);
  assert.match(sidebar, /toggleSessionSelectionWithLimit/);
  assert.match(sidebar, /toggleSelectAllLoadedWithLimit/);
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
