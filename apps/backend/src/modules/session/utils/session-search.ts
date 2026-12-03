/** 侧边栏会话搜索：按标题或消息正文关键词匹配，仅限当前用户。不做语义/向量检索。 */
export const SESSION_SEARCH_MAX_LENGTH = 100;

export const normalizeSessionSearchKeyword = (raw?: string | null): string | undefined => {
  if (typeof raw !== 'string') return undefined;
  const keyword = raw.trim().slice(0, SESSION_SEARCH_MAX_LENGTH);
  return keyword || undefined;
};

/** Prisma `contains` 会走 SQL LIKE，需把 %、_、\ 当成字面量。 */
export const escapeLikePattern = (value: string): string => value.replace(/[\\%_]/g, (ch) => `\\${ch}`);

export const sessionSearchWhere = (userId: string, keyword?: string | null) => {
  const normalized = normalizeSessionSearchKeyword(keyword);
  if (!normalized) return { userId };
  const pattern = escapeLikePattern(normalized);
  return {
    userId,
    OR: [{ title: { contains: pattern } }, { messages: { some: { content: { contains: pattern } } } }]
  };
};
