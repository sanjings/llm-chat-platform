/** 侧边栏会话搜索关键词：只做字面匹配，不做语义或向量检索。 */
export const SESSION_SEARCH_MAX_LENGTH = 100;
export const SESSION_SEARCH_DEBOUNCE_MS = 300;

export const normalizeSessionSearchKeyword = (raw: string): string => raw.trim().slice(0, SESSION_SEARCH_MAX_LENGTH);
