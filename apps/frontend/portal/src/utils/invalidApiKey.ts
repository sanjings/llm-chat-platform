import { isQuotaExhausted, QUOTA_EXHAUSTED_CODE, QUOTA_EXHAUSTED_MESSAGE } from './quotaExhausted';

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

/** 展示服务端已区分的提示；未知时回退到锁定原句或通用无效 Key 文案，绝不回显原始密钥。 */
export const resolveChatFailureMessage = (
  reason: string,
  options?: { code?: string; keySource?: ApiKeySource; quotaFailed?: boolean; invalidKey?: boolean }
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
  return reason || '请求失败';
};
