import { requestGet, requestPost, requestPut } from '@/services/request';
import type { RequestSessionListResponse } from '@/services/swagger/session';

export type SessionItem = RequestSessionListResponse['list'][number] & {
  /** 会话置顶时间；非空表示已置顶 */
  pinnedAt?: string | null;
  /** 会话系统提示词；空表示未设置 */
  systemPrompt?: string | null;
};

/** 更新会话系统提示词（传空或 null 清除）。 */
export const requestSessionUpdateSystemPrompt = (id: string, systemPrompt: string | null) =>
  requestPost<SessionItem>('/api/session/system-prompt/update', { id, systemPrompt });

export type SessionListPageResponse = Omit<RequestSessionListResponse, 'list'> & {
  list: SessionItem[];
};

export type BatchDeleteSessionsResponse = {
  deletedIds: string[];
  deletedCount: number;
};

/** 当前用户的会话列表（置顶优先）；传入 q 时按标题或消息正文关键词搜索。 */
export const requestSessionListPage = (params: { pageNo?: string; pageSize?: string; q?: string }) =>
  requestGet<SessionListPageResponse>('/api/session/list', {
    pageNo: params.pageNo,
    pageSize: params.pageSize,
    ...(params.q ? { q: params.q } : {})
  });

/** 置顶或取消置顶当前用户的会话。 */
export const requestSessionPin = (id: string, pinned: boolean) =>
  requestPut<SessionItem>(`/api/session/${encodeURIComponent(id)}/pin`, { pinned });

/** 批量删除当前用户的多个会话（后端校验归属权）。 */
export const requestBatchDeleteSessions = (ids: string[]) =>
  requestPost<BatchDeleteSessionsResponse>('/api/session/batch-delete', { ids });
