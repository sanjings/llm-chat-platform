export type ShareItem = {
  id: string;
  token: string;
  sessionId: string;
  title: string;
  createTime: string;
  updateTime: string;
};

export type ShareRevokeResult = {
  revoked: boolean;
};

export type PublicShareMessage = {
  role: 'user' | 'assistant';
  content: string;
  reasoning: string | null;
  modelId: string | null;
  createTime: string | null;
};

export type PublicShare = {
  title: string;
  createdAt: string;
  messages: PublicShareMessage[];
};

export type PublicShareFetchResult =
  | { status: 'ok'; data: PublicShare }
  | { status: 'not_found'; message: string }
  | { status: 'rate_limited'; message: string }
  | { status: 'error'; message: string };

export const PUBLIC_SHARE_NOT_FOUND_MESSAGE = '分享链接不存在或已被作者撤销';
export const PUBLIC_SHARE_RATE_LIMIT_MESSAGE = '请求过于频繁，请稍后再试';
export const PUBLIC_SHARE_GENERIC_ERROR_MESSAGE = '加载分享内容失败，请稍后重试';
export const PUBLIC_SHARE_NETWORK_ERROR_MESSAGE = '网络异常，请检查网络后重试';

export const buildPublicSharePath = (token: string): string => `/share/${encodeURIComponent(token)}`;
export const buildPublicShareUrl = (token: string, origin: string): string =>
  `${origin.replace(/\/+$/, '')}${buildPublicSharePath(token)}`;

const PUBLIC_SHARE_MAX_MESSAGES = 500;

type RecordLike = Record<string, unknown>;

const isRecord = (value: unknown): value is RecordLike =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const readEnvelopeCode = (body: RecordLike | null): number | null => {
  if (!body) return null;
  const raw = body.code;
  if (typeof raw === 'number' && Number.isInteger(raw)) return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw)) return Number(raw);
  return null;
};

const readOptionalString = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export const parsePublicShareData = (data: unknown): PublicShare | null => {
  if (!isRecord(data)) return null;
  if (typeof data.title !== 'string' || typeof data.createdAt !== 'string') return null;
  if (!Array.isArray(data.messages) || data.messages.length === 0 || data.messages.length > PUBLIC_SHARE_MAX_MESSAGES) {
    return null;
  }
  const messages: PublicShareMessage[] = [];
  for (const item of data.messages) {
    if (!isRecord(item)) continue;
    if (item.role !== 'user' && item.role !== 'assistant') continue;
    if (typeof item.content !== 'string') continue;
    messages.push({
      role: item.role,
      content: item.content,
      reasoning: readOptionalString(item.reasoning),
      modelId: readOptionalString(item.modelId),
      createTime: readOptionalString(item.createTime)
    });
  }
  if (messages.length === 0) return null;
  return {
    title: data.title,
    createdAt: data.createdAt,
    messages
  };
};

export const fetchPublicShare = async (token: string): Promise<PublicShareFetchResult> => {
  const safeToken = typeof token === 'string' ? token.trim() : '';
  if (!safeToken) {
    return { status: 'not_found', message: PUBLIC_SHARE_NOT_FOUND_MESSAGE };
  }

  let response: Response;
  try {
    response = await fetch(`/api/share/${encodeURIComponent(safeToken)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      cache: 'no-store'
    });
  } catch {
    return { status: 'error', message: PUBLIC_SHARE_NETWORK_ERROR_MESSAGE };
  }

  let body: RecordLike | null = null;
  try {
    const parsed: unknown = await response.json();
    body = isRecord(parsed) ? parsed : null;
  } catch {
    body = null;
  }

  const code = readEnvelopeCode(body);
  if (response.status === 404 || code === 404) {
    return { status: 'not_found', message: PUBLIC_SHARE_NOT_FOUND_MESSAGE };
  }
  if (response.status === 429 || code === 429) {
    return { status: 'rate_limited', message: PUBLIC_SHARE_RATE_LIMIT_MESSAGE };
  }
  if (!response.ok) {
    return { status: 'error', message: PUBLIC_SHARE_GENERIC_ERROR_MESSAGE };
  }
  if (code !== null && code !== 200) {
    const message = typeof body?.message === 'string' && body.message.trim() ? body.message.trim() : '';
    return { status: 'error', message: message || PUBLIC_SHARE_GENERIC_ERROR_MESSAGE };
  }

  const data = parsePublicShareData(body?.data);
  if (!data) {
    return { status: 'error', message: PUBLIC_SHARE_GENERIC_ERROR_MESSAGE };
  }
  return { status: 'ok', data };
};
