import { requestGet } from '@/services/request';
import type { RequestSessionListResponse } from '@/services/swagger/session';

/** 当前用户的会话列表；传入 q 时按标题或消息正文关键词搜索。 */
export const requestSessionListPage = (params: { pageNo?: string; pageSize?: string; q?: string }) =>
  requestGet<RequestSessionListResponse>('/api/session/list', {
    pageNo: params.pageNo,
    pageSize: params.pageSize,
    ...(params.q ? { q: params.q } : {})
  });
