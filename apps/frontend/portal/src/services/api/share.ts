import { ApiResponseCode, requestDelete, requestGet, requestPost } from '@/services/request';
import type { ShareItem, ShareRevokeResult } from './sharePublic';

export {
  buildPublicSharePath,
  buildPublicShareUrl,
  fetchPublicShare,
  PUBLIC_SHARE_GENERIC_ERROR_MESSAGE,
  PUBLIC_SHARE_NETWORK_ERROR_MESSAGE,
  PUBLIC_SHARE_NOT_FOUND_MESSAGE,
  PUBLIC_SHARE_RATE_LIMIT_MESSAGE,
  type PublicShare,
  type PublicShareFetchResult,
  type PublicShareMessage,
  type ShareItem,
  type ShareRevokeResult
} from './sharePublic';

export const requestSessionShareGet = async (sessionId: string): Promise<ShareItem | null> => {
  const res = await requestGet<ShareItem | null>(`/api/session/${encodeURIComponent(sessionId)}/share`);
  if (res.code !== ApiResponseCode.SUCCESS) {
    throw new Error(res.message || '获取分享信息失败');
  }
  return res.data ?? null;
};

export const requestSessionShareCreate = async (
  sessionId: string,
  options?: { refreshSnapshot?: boolean }
): Promise<ShareItem> => {
  const res = await requestPost<ShareItem>(`/api/session/${encodeURIComponent(sessionId)}/share`, {
    ...(options?.refreshSnapshot ? { refreshSnapshot: true } : {})
  });
  if (res.code !== ApiResponseCode.SUCCESS || !res.data?.token) {
    throw new Error(res.message || '生成分享链接失败');
  }
  return res.data;
};

export const requestSessionShareRevoke = async (sessionId: string): Promise<ShareRevokeResult> => {
  const res = await requestDelete<ShareRevokeResult>(`/api/session/${encodeURIComponent(sessionId)}/share`);
  if (res.code !== ApiResponseCode.SUCCESS || !res.data) {
    throw new Error(res.message || '撤销分享链接失败');
  }
  return res.data;
};
