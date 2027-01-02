import { ApiResponseCode, requestDelete, requestGet, requestPost } from '@/services/request';

export type PromptPresetItem = {
  id: string;
  name: string;
  content: string;
  sortOrder: number;
  createTime?: string;
  updateTime?: string;
};

const asPromptPresetItem = (data: Partial<PromptPresetItem> | null | undefined): PromptPresetItem => ({
  id: typeof data?.id === 'string' ? data.id : '',
  name: typeof data?.name === 'string' ? data.name : '',
  content: typeof data?.content === 'string' ? data.content : '',
  sortOrder: typeof data?.sortOrder === 'number' ? data.sortOrder : 0,
  createTime: typeof data?.createTime === 'string' ? data.createTime : undefined,
  updateTime: typeof data?.updateTime === 'string' ? data.updateTime : undefined
});

/** 当前登录用户的个人系统提示词预设，按 sortOrder 升序返回。 */
export const requestPromptPresetList = async (): Promise<PromptPresetItem[]> => {
  const res = await requestGet<Partial<PromptPresetItem>[]>('/api/prompt-preset/list');
  if (res.code !== ApiResponseCode.SUCCESS) {
    throw new Error(res.message || '个人预设加载失败');
  }
  return Array.isArray(res.data)
    ? res.data
        .filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string')
        .map((item) => asPromptPresetItem(item))
    : [];
};

/** 新建个人预设；服务端会再次校验 trim 后名称 1..20 字、正文 1..2000 字与 20 条上限。 */
export const requestPromptPresetCreate = async (name: string, content: string): Promise<PromptPresetItem> => {
  const res = await requestPost<Partial<PromptPresetItem>>('/api/prompt-preset/create', { name, content });
  if (res.code !== ApiResponseCode.SUCCESS) {
    throw new Error(res.message || '预设保存失败');
  }
  return asPromptPresetItem(res.data);
};

/** 更新个人预设；服务端按当前登录用户校验归属权。 */
export const requestPromptPresetUpdate = async (
  id: string,
  name: string,
  content: string
): Promise<PromptPresetItem> => {
  const res = await requestPost<Partial<PromptPresetItem>>('/api/prompt-preset/update', { id, name, content });
  if (res.code !== ApiResponseCode.SUCCESS) {
    throw new Error(res.message || '预设更新失败');
  }
  return asPromptPresetItem(res.data);
};

/** 删除个人预设；仅删除预设本身，已写入会话的 systemPrompt 快照不受影响。 */
export const requestPromptPresetDelete = async (id: string): Promise<void> => {
  const res = await requestDelete(`/api/prompt-preset/delete/${encodeURIComponent(id)}`);
  if (res.code !== ApiResponseCode.SUCCESS) {
    throw new Error(res.message || '预设删除失败');
  }
};
