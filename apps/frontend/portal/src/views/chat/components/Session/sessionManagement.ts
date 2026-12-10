export type PinnableSessionLike = {
  id: string;
  pinnedAt?: string | null;
};

/** 与后端 BatchDeleteSessionsDto 的单次上限保持一致。 */
export const BATCH_DELETE_MAX_SELECTION = 100;
export const BATCH_DELETE_LIMIT_MESSAGE = '单次最多清理 100 条';
export const BATCH_DELETE_SELECT_ALL_TRUNCATED_MESSAGE = '单次最多清理 100 条，已选中前 100 条';

export const isSessionPinned = (session: Pick<PinnableSessionLike, 'pinnedAt'>): boolean =>
  Boolean(typeof session.pinnedAt === 'string' && session.pinnedAt.trim());

/** 将服务端已排好序的会话列表拆分为置顶组与普通组，严格保留组内原始顺序。 */
export const splitPinnedSessions = <T extends PinnableSessionLike>(
  list: readonly T[]
): { pinned: T[]; unpinned: T[] } => {
  const pinned: T[] = [];
  const unpinned: T[] = [];
  for (const item of list) {
    if (isSessionPinned(item)) {
      pinned.push(item);
    } else {
      unpinned.push(item);
    }
  }
  return { pinned, unpinned };
};

/** 切换单条会话的勾选状态，新增勾选不超过单次清理上限。 */
export const toggleSessionSelectionWithLimit = (
  selectedIds: readonly string[],
  sessionId: string,
  limit = BATCH_DELETE_MAX_SELECTION
): { selectedIds: string[]; limitReached: boolean } => {
  if (selectedIds.includes(sessionId)) {
    return {
      selectedIds: selectedIds.filter((id) => id !== sessionId),
      limitReached: false
    };
  }
  if (selectedIds.length >= limit) {
    return {
      selectedIds: [...selectedIds],
      limitReached: true
    };
  }
  return {
    selectedIds: [...selectedIds, sessionId],
    limitReached: false
  };
};

/** 切换单条会话的勾选状态。 */
export const toggleSessionSelection = (
  selectedIds: readonly string[],
  sessionId: string,
  limit = BATCH_DELETE_MAX_SELECTION
): string[] => toggleSessionSelectionWithLimit(selectedIds, sessionId, limit).selectedIds;

/** 判断当前可选范围（最多前 limit 条已加载项）是否均已被选中。 */
export const areAllLoadedSelected = (
  selectedIds: readonly string[],
  loadedIds: readonly string[],
  limit = BATCH_DELETE_MAX_SELECTION
): boolean => {
  const selectableIds = [...new Set(loadedIds)].slice(0, limit);
  if (!selectableIds.length) return false;
  const selected = new Set(selectedIds);
  return selectableIds.every((id) => selected.has(id));
};

/** 切换「全选当前已加载项 / 取消全选」，超出上限时仅选中前 limit 条并返回 truncated 标记。 */
export const toggleSelectAllLoadedWithLimit = (
  selectedIds: readonly string[],
  loadedIds: readonly string[],
  limit = BATCH_DELETE_MAX_SELECTION
): { selectedIds: string[]; truncated: boolean } => {
  const uniqueLoaded = [...new Set(loadedIds)];
  if (!uniqueLoaded.length) {
    return { selectedIds: [], truncated: false };
  }
  if (areAllLoadedSelected(selectedIds, uniqueLoaded, limit)) {
    return { selectedIds: [], truncated: false };
  }
  return {
    selectedIds: uniqueLoaded.slice(0, limit),
    truncated: uniqueLoaded.length > limit
  };
};

/** 切换「全选当前已加载项 / 取消全选」。 */
export const toggleSelectAllLoaded = (
  selectedIds: readonly string[],
  loadedIds: readonly string[],
  limit = BATCH_DELETE_MAX_SELECTION
): string[] => toggleSelectAllLoadedWithLimit(selectedIds, loadedIds, limit).selectedIds;

/** 列表刷新或搜索变更后，裁剪掉已不在当前列表中的勾选 ID，并保证数量不超过上限。 */
export const pruneSelectedSessionIds = (
  selectedIds: readonly string[],
  loadedIds: readonly string[],
  limit = BATCH_DELETE_MAX_SELECTION
): string[] => {
  if (!selectedIds.length || !loadedIds.length) return [];
  const loaded = new Set(loadedIds);
  return selectedIds.filter((id) => loaded.has(id)).slice(0, limit);
};

/** 判断待删除列表是否包含当前正在打开的会话。 */
export const includesActiveSession = (selectedIds: readonly string[], activeSessionId?: string | null): boolean =>
  Boolean(activeSessionId && selectedIds.includes(activeSessionId));
