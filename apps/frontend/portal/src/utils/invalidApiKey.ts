import { isQuotaExhausted, QUOTA_EXHAUSTED_CODE, QUOTA_EXHAUSTED_MESSAGE } from './quotaExhausted.ts';

export const INVALID_API_KEY_CODE = 'invalid_api_key' as const;

export type ApiKeySource = 'user' | 'platform';

export const invalidApiKeyMessage = (source?: ApiKeySource): string => {
  if (source === 'user') return '你配置的 API Key 无效或已被拒绝，请在设置中更新后再试。';
  if (source === 'platform') return '平台密钥无效或已被拒绝，暂时无法完成本次回复。';
  return 'API Key 无效或已被拒绝，请稍后再试。';
};

const INVALID_KEY_HINT =
  /invalid[_-\s]?api[_-\s]?key|incorrect[_-\s]?api[_-\s]?key|invalid[_-\s]?token|invalid_api_key|authentication\s*fail|unauthorized|api[_-\s]?key[_-\s]?(is[_-\s]?)?(invalid|disabled|revoked|not[_-\s]?found)|invalid[_-\s]?authentication|密钥(无效|错误|被拒绝)|无效的?(api\s*)?key|api\s*key\s*(无效|错误)|未授权|认证失败|API Key 无效或已被拒绝|平台密钥无效或已被拒绝/i;

export const isInvalidApiKey = (error: unknown): boolean => {
  if (isQuotaExhausted(error)) return false;
  const parts: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) parts.push(value);
  };
  push(error);
  if (error instanceof Error) {
    push(error.message);
    const code = (error as { code?: unknown }).code;
    if (code === INVALID_API_KEY_CODE) return true;
  }
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; code?: unknown; status?: unknown };
    push(record.message);
    if (record.code === INVALID_API_KEY_CODE) return true;
    if (record.status === 401) return true;
  }
  return INVALID_KEY_HINT.test(parts.join(' '));
};

export const asApiKeySource = (value: unknown): ApiKeySource | undefined =>
  value === 'user' || value === 'platform' ? value : undefined;

const NETWORK_HINT =
  /failed to fetch|networkerror|network error|err_connection|econnrefused|econnreset|fetch failed|load failed|网络(连接)?(中断|异常|错误)|网络不可用/i;
const TIMEOUT_HINT = /timeout|timed out|请求超时|超时/i;
const RATE_LIMIT_HINT = /rate[-_ ]?limit|too many requests|429|请求过于频繁|限流/i;
const MODEL_UNAVAILABLE_HINT =
  /model.*not.*found|model.*unavailable|model.*disabled|模型.*不可用|模型.*不存在|model.*does not exist|no such model/i;

export const isNetworkError = (error: unknown): boolean => {
  const parts: string[] = [];
  if (error instanceof Error) parts.push(error.message);
  if (typeof error === 'string') parts.push(error);
  if (error && typeof error === 'object') {
    const r = error as { message?: unknown; code?: unknown; name?: unknown };
    if (typeof r.message === 'string') parts.push(r.message);
    if (typeof r.code === 'string') parts.push(r.code);
    if (typeof r.name === 'string') parts.push(r.name);
  }
  return NETWORK_HINT.test(parts.join(' '));
};

export const isTimeoutError = (error: unknown): boolean => {
  const parts: string[] = [];
  if (error instanceof Error) {
    parts.push(error.message);
    if (error.name) parts.push(error.name);
  }
  if (typeof error === 'string') parts.push(error);
  if (error && typeof error === 'object') {
    const r = error as { message?: unknown; code?: unknown; name?: unknown };
    if (typeof r.message === 'string') parts.push(r.message);
    if (typeof r.code === 'string') parts.push(r.code);
    if (typeof r.name === 'string') parts.push(r.name);
  }
  if (error instanceof DOMException && error.name === 'AbortError') return false;
  return TIMEOUT_HINT.test(parts.join(' '));
};

export const isRateLimited = (error: unknown): boolean => {
  if (isQuotaExhausted(error)) return false;
  const parts: string[] = [];
  if (error instanceof Error) parts.push(error.message);
  if (typeof error === 'string') parts.push(error);
  if (error && typeof error === 'object') {
    const r = error as { message?: unknown; code?: unknown; status?: unknown };
    if (typeof r.message === 'string') parts.push(r.message);
    if (typeof r.code === 'string') parts.push(r.code);
    if (typeof r.status === 'number') parts.push(String(r.status));
  }
  return RATE_LIMIT_HINT.test(parts.join(' '));
};

export const isModelUnavailable = (error: unknown): boolean => {
  const parts: string[] = [];
  if (error instanceof Error) parts.push(error.message);
  if (typeof error === 'string') parts.push(error);
  if (error && typeof error === 'object') {
    const r = error as { message?: unknown; code?: unknown };
    if (typeof r.message === 'string') parts.push(r.message);
    if (typeof r.code === 'string') parts.push(r.code);
  }
  return MODEL_UNAVAILABLE_HINT.test(parts.join(' '));
};

/** 展示服务端已区分的提示；未知时回退到锁定原句或通用无效 Key 文案，绝不回显原始密钥。 */
export const resolveChatFailureMessage = (
  reason: string,
  options?: {
    code?: string;
    keySource?: ApiKeySource;
    quotaFailed?: boolean;
    invalidKey?: boolean;
    networkFailed?: boolean;
    timeoutFailed?: boolean;
    rateLimited?: boolean;
    modelUnavailable?: boolean;
  }
): string => {
  const quotaFailed = options?.quotaFailed || options?.code === QUOTA_EXHAUSTED_CODE || isQuotaExhausted(reason);
  if (quotaFailed) {
    return reason.includes(QUOTA_EXHAUSTED_MESSAGE) ? reason : QUOTA_EXHAUSTED_MESSAGE;
  }
  const invalidKey = options?.invalidKey || options?.code === INVALID_API_KEY_CODE || isInvalidApiKey(reason);
  if (invalidKey) {
    if (reason.includes('API Key 无效') || reason.includes('平台密钥无效')) return reason;
    return invalidApiKeyMessage(options?.keySource);
  }
  const rateLimited = options?.rateLimited || isRateLimited(reason);
  if (rateLimited) {
    return '请求过于频繁或额度受限，请稍后重试。';
  }
  const modelUnavailable = options?.modelUnavailable || isModelUnavailable(reason);
  if (modelUnavailable) {
    return '当前模型不可用，请切换模型后重试。';
  }
  const timeoutFailed = options?.timeoutFailed || options?.code === 'timeout' || isTimeoutError(reason);
  if (timeoutFailed) {
    return '请求超时，请重试。';
  }
  const networkFailed = options?.networkFailed || options?.code === 'connection_closed' || isNetworkError(reason);
  if (networkFailed) {
    return '网络连接中断，请检查网络后重试。';
  }
  return reason || '请求失败';
};
