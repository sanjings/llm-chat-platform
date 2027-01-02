import {
  PUBLIC_SHARE_GENERIC_ERROR_MESSAGE,
  PUBLIC_SHARE_NOT_FOUND_MESSAGE,
  PUBLIC_SHARE_RATE_LIMIT_MESSAGE,
  type PublicShare,
  type PublicShareFetchResult
} from '../../services/api/sharePublic.ts';

export type SharePageState =
  | { kind: 'loading' }
  | { kind: 'ready'; data: PublicShare }
  | { kind: 'not_found'; title: string; description: string }
  | { kind: 'rate_limited'; title: string; description: string }
  | { kind: 'error'; title: string; description: string };

export const SHARE_PAGE_COPY = {
  notFound: {
    title: PUBLIC_SHARE_NOT_FOUND_MESSAGE,
    description: '链接可能已被作者撤销、已过期，或从未生成。请向分享者确认后重试。'
  },
  rateLimited: {
    title: '访问过于频繁，请稍后再试',
    description: `${PUBLIC_SHARE_RATE_LIMIT_MESSAGE}，请稍等片刻后再重新加载此分享。`
  },
  error: {
    title: '加载分享内容失败',
    description: PUBLIC_SHARE_GENERIC_ERROR_MESSAGE
  }
} as const;

export const resolveSharePageState = (result: PublicShareFetchResult): SharePageState => {
  if (result.status === 'ok') return { kind: 'ready', data: result.data };
  if (result.status === 'not_found') return { kind: 'not_found', ...SHARE_PAGE_COPY.notFound };
  if (result.status === 'rate_limited') return { kind: 'rate_limited', ...SHARE_PAGE_COPY.rateLimited };
  return {
    kind: 'error',
    title: SHARE_PAGE_COPY.error.title,
    description: result.message || SHARE_PAGE_COPY.error.description
  };
};

export const formatShareTimestamp = (value: string | null | undefined): string => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
