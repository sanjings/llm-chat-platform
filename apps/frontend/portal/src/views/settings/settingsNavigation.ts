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
  /** 指定进入设置后默认打开的分区，例如模型不可用时直达「模型与密钥」。 */
  section?: SettingsSectionKey;
};

/** 只接受对话路由，避免把用户带回登录页或外部地址。 */
const CHAT_PATH_REG = /^\/chat(?:\/[^/?#]+)?$/;

export const createSettingsEntryState = (from: string, section?: SettingsSectionKey): SettingsLocationState => ({
  from,
  ...(section ? { section } : {})
});

/** 校验入口带来的分区参数，非法或缺省时回到「通用」。 */
export const resolveSettingsSection = (state: unknown): SettingsSectionKey => {
  const section = (state as SettingsLocationState | null)?.section;
  return SETTINGS_SECTIONS.some((item) => item.key === section) ? (section as SettingsSectionKey) : 'general';
};

/** 直接访问或刷新设置页时 state 会丢失，此时回到新对话页。 */
export const resolveSettingsReturnPath = (state: unknown): string => {
  const from = (state as SettingsLocationState | null)?.from;
  return typeof from === 'string' && CHAT_PATH_REG.test(from) ? from : '/chat';
};
