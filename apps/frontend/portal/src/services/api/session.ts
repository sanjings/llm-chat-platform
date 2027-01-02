import { requestDelete, requestGet, requestPost, requestPut } from '@/services/request';
import type { RequestSessionListResponse } from '@/services/swagger/session';

export type SessionItem = RequestSessionListResponse['list'][number] & {
  /** 会话置顶时间；非空表示已置顶 */
  pinnedAt?: string | null;
  /** 会话系统提示词；空表示未设置 */
  systemPrompt?: string | null;
  /** 长对话压缩后的上下文摘要，上限 4000 字 */
  contextSummary?: string | null;
  /** 摘要已覆盖的最后一条历史消息 ID；非空表示摘要生效 */
  summaryUpToMessageId?: number | null;
  /** 所属分组 ID；空表示未分组 */
  groupId?: string | null;
};

/** 更新会话系统提示词（传空或 null 清除）。 */
export const requestSessionUpdateSystemPrompt = (id: string, systemPrompt: string | null) =>
  requestPost<SessionItem>('/api/session/system-prompt/update', { id, systemPrompt });

/** 编辑或清除会话上下文摘要（传空或 null 同时清锚点；流式生成中会被服务端拒绝）。 */
export const requestSessionUpdateSummary = (id: string, contextSummary: string | null) =>
  requestPut<SessionItem>(`/api/session/${encodeURIComponent(id)}/summary`, { contextSummary });

/** 切换会话绑定的模型（仅对后续新消息、编辑重发、重新生成生效；流式进行中不可切换）。 */
export const requestSessionUpdateModel = (id: string, modelId: string) =>
  requestPut<SessionItem>(`/api/session/${encodeURIComponent(id)}/model`, { modelId });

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

export type SessionGroupColor = 'blue' | 'amber' | 'green' | 'rose' | 'violet';

export type SessionGroupItem = {
  id: string;
  userId: string;
  name: string;
  color: SessionGroupColor | string;
  sortOrder: number;
  createTime: string;
  updateTime: string;
};

export const SESSION_GROUP_COLORS: SessionGroupColor[] = ['blue', 'amber', 'green', 'rose', 'violet'];

/** 当前用户的会话分组列表。 */
export const requestSessionGroupList = () => requestGet<SessionGroupItem[]>('/api/session/group/list');

/** 新建会话分组。 */
export const requestSessionGroupCreate = (name: string, color: string) =>
  requestPost<SessionGroupItem>('/api/session/group/create', { name, color });

/** 重命名或更换分组颜色。 */
export const requestSessionGroupUpdate = (id: string, payload: { name?: string; color?: string }) =>
  requestPost<SessionGroupItem>('/api/session/group/update', { id, ...payload });

/** 删除分组（仅解散，不删除会话）。 */
export const requestSessionGroupDelete = (id: string) =>
  requestDelete(`/api/session/group/delete/${encodeURIComponent(id)}`);

/** 将已有会话移入/移出分组（groupId 为空表示移出）。 */
export const requestSessionMoveToGroup = (sessionId: string, groupId: string | null) =>
  requestPut<SessionItem>(`/api/session/${encodeURIComponent(sessionId)}/group`, { groupId });

export const requestSessionGroupMoveSession = (sessionId: string, groupId: string | null) =>
  requestPost<SessionItem>('/api/session/group/move-session', { sessionId, groupId });
