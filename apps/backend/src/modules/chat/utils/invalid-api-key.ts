import { isQuotaExhausted } from './quota-exhausted';

/**
 * 只在上游明确表示认证/密钥失败时为真。
 * 额度用尽优先走额度判断；普通 403 或未说明原因的拒绝不算密钥无效。
 */
const INVALID_KEY_HINT =
  /invalid[_-\s]?api[_-\s]?key|incorrect[_-\s]?api[_-\s]?key|invalid[_-\s]?token|invalid_api_key|authentication\s*fail|unauthorized|api[_-\s]?key[_-\s]?(is[_-\s]?)?(invalid|disabled|revoked|not[_-\s]?found)|invalid[_-\s]?authentication|密钥(无效|错误|被拒绝)|无效的?(api\s*)?key|api\s*key\s*(无效|错误)|未授权|认证失败/i;

const statusOf = (error: unknown): number | undefined => {
  if (!error || typeof error !== 'object') return undefined;
  const record = error as { upstreamStatus?: unknown; status?: unknown; response?: { status?: unknown } };
  if (typeof record.upstreamStatus === 'number') return record.upstreamStatus;
  if (typeof record.response?.status === 'number') return record.response.status;
  if (typeof record.status === 'number') return record.status;
  return undefined;
};

const textOf = (error: unknown): string => {
  const parts: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) parts.push(value);
  };
  push(error);
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; upstreamBody?: unknown; response?: { data?: unknown } };
    push(record.message);
    push(record.upstreamBody);
    if (typeof record.response?.data === 'string') push(record.response.data);
  }
  if (error instanceof Error) push(error.message);
  return parts.join(' ');
};

export const isInvalidApiKey = (error: unknown): boolean => {
  if (isQuotaExhausted(error)) return false;
  const text = textOf(error);
  if (INVALID_KEY_HINT.test(text)) return true;
  return statusOf(error) === 401;
};
