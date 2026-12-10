export type PinnableSessionLike = {
  id: string;
  pinnedAt?: string | null;
};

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

/** 切换单条会话的勾选状态。 */
export const toggleSessionSelection = (selectedIds: readonly string[], sessionId: string): string[] => {
  if (selectedIds.includes(sessionId)) {
    return selectedIds.filter((id) => id !== sessionId);
  }
  return [...selectedIds, sessionId];
};

/** 判断当前已加载的全部会话是否均已被选中。 */
export const areAllLoadedSelected = (selectedIds: readonly string[], loadedIds: readonly string[]): boolean => {
  if (!loadedIds.length) return false;
  const selected = new Set(selectedIds);
  return loadedIds.every((id) => selected.has(id));
};

/** 切换「全选当前已加载项 / 取消全选」。 */
export const toggleSelectAllLoaded = (selectedIds: readonly string[], loadedIds: readonly string[]): string[] => {
  if (!loadedIds.length) return [];
  if (areAllLoadedSelected(selectedIds, loadedIds)) return [];
  return [...new Set(loadedIds)];
};

/** 列表刷新或搜索变更后，裁剪掉已不在当前列表中的勾选 ID。 */
export const pruneSelectedSessionIds = (selectedIds: readonly string[], loadedIds: readonly string[]): string[] => {
  if (!selectedIds.length || !loadedIds.length) return [];
  const loaded = new Set(loadedIds);
  return selectedIds.filter((id) => loaded.has(id));
};

/** 判断待删除列表是否包含当前正在打开的会话。 */
export const includesActiveSession = (selectedIds: readonly string[], activeSessionId?: string | null): boolean =>
  Boolean(activeSessionId && selectedIds.includes(activeSessionId));
