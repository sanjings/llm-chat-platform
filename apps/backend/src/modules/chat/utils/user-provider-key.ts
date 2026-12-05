export const USER_LLM_PROVIDERS = ['dashscope', 'openai_compatible'] as const;
export type UserLlmProvider = (typeof USER_LLM_PROVIDERS)[number];

export type ApiKeySource = 'user' | 'platform';

export const isUserLlmProvider = (value: unknown): value is UserLlmProvider =>
  value === 'dashscope' || value === 'openai_compatible';

export const providerDisplayName = (provider: UserLlmProvider): string =>
  provider === 'dashscope' ? '通义千问' : 'DeepSeek';

export const INVALID_API_KEY_CODE = 'invalid_api_key' as const;

export const invalidApiKeyMessage = (source?: ApiKeySource): string => {
  if (source === 'user') return '你配置的 API Key 无效或已被拒绝，请在设置中更新后再试。';
  if (source === 'platform') return '平台密钥无效或已被拒绝，暂时无法完成本次回复。';
  return 'API Key 无效或已被拒绝，请稍后再试。';
};

export const keySourceOf = (error: unknown): ApiKeySource | undefined => {
  if (!error || typeof error !== 'object') return undefined;
  const source = (error as { keySource?: unknown }).keySource;
  return source === 'user' || source === 'platform' ? source : undefined;
};

export const withKeySource = (error: unknown, keySource: ApiKeySource): unknown => {
  if (error && typeof error === 'object') {
    (error as { keySource?: ApiKeySource }).keySource = keySource;
    return error;
  }
  return Object.assign(new Error(typeof error === 'string' ? error : 'AI 服务请求失败'), { keySource });
};
