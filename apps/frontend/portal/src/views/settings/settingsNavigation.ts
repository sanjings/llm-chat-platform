export const SETTINGS_PATH = '/settings';

export type SettingsSectionKey = 'general' | 'models' | 'account';

export type SettingsSectionMeta = {
  key: SettingsSectionKey;
  label: string;
};

export const SETTINGS_SECTIONS: readonly SettingsSectionMeta[] = [
  { key: 'general', label: '通用' },
  { key: 'models', label: '模型与密钥' },
  { key: 'account', label: '账号与安全' }
];

export type SettingsLocationState = {
  /** 进入设置前所在的对话路由，返回时原样跳回。 */
  from?: string;
};

/** 只接受对话路由，避免把用户带回登录页或外部地址。 */
const CHAT_PATH_REG = /^\/chat(?:\/[^/?#]+)?$/;

export const createSettingsEntryState = (from: string): SettingsLocationState => ({ from });

/** 直接访问或刷新设置页时 state 会丢失，此时回到新对话页。 */
export const resolveSettingsReturnPath = (state: unknown): string => {
  const from = (state as SettingsLocationState | null)?.from;
  return typeof from === 'string' && CHAT_PATH_REG.test(from) ? from : '/chat';
};
