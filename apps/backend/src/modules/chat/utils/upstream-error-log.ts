const MAX_LOG_MESSAGE_LENGTH = 200;

type UpstreamErrorLike = {
  code?: unknown;
  status?: unknown;
  upstreamStatus?: unknown;
  message?: unknown;
  response?: { status?: unknown };
  config?: { url?: unknown; baseURL?: unknown };
};

const scrubSensitiveText = (text: string): string =>
  text
    .replace(/Bearer\s+[^\s,;'"`]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{4,}\b/g, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();

/** 剥离 URL 中的敏感查询参数、锚点与认证段，只保留协议、主机与路径。 */
export const sanitizeLogUrl = (rawUrl?: unknown, rawBaseUrl?: unknown): string | undefined => {
  const urlText = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  const baseText = typeof rawBaseUrl === 'string' ? rawBaseUrl.trim() : '';
  if (!urlText && !baseText) return undefined;
  try {
    const parsed = baseText ? new URL(urlText, baseText) : new URL(urlText);
    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    const fallback = (urlText || baseText).split(/[?#]/)[0]?.trim();
    return fallback ? scrubSensitiveText(fallback) : undefined;
  }
};

export type SafeUpstreamErrorSummary = {
  status?: number;
  code?: string;
  url?: string;
  message: string;
};

/**
 * 从上游 Axios / 网络异常中提取脱敏后的必要排障字段，
 * 绝不透传 config.headers.Authorization 等原始请求对象给日志系统。
 */
export const extractSafeUpstreamError = (error: unknown): SafeUpstreamErrorSummary => {
  const err = (error && typeof error === 'object' ? error : {}) as UpstreamErrorLike;
  const rawStatus = err.upstreamStatus ?? err.response?.status ?? err.status;
  const status = typeof rawStatus === 'number' && Number.isFinite(rawStatus) ? rawStatus : undefined;
  const code = typeof err.code === 'string' && err.code.trim() ? err.code.trim() : undefined;
  const url = sanitizeLogUrl(err.config?.url, err.config?.baseURL);

  const rawMessage =
    typeof err.message === 'string'
      ? err.message
      : error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : 'Unknown upstream error';
  const cleaned = scrubSensitiveText(rawMessage) || 'Unknown upstream error';
  const message = cleaned.length > MAX_LOG_MESSAGE_LENGTH ? `${cleaned.slice(0, MAX_LOG_MESSAGE_LENGTH)}…` : cleaned;

  return {
    ...(status !== undefined ? { status } : {}),
    ...(code ? { code } : {}),
    ...(url ? { url } : {}),
    message
  };
};

export const formatSafeUpstreamErrorForLog = (error: unknown): string => {
  const summary = extractSafeUpstreamError(error);
  const parts: string[] = [];
  if (summary.status !== undefined) parts.push(`status=${summary.status}`);
  if (summary.code) parts.push(`code=${summary.code}`);
  if (summary.url) parts.push(`url=${summary.url}`);
  parts.push(`message=${summary.message}`);
  return parts.join(' ');
};
