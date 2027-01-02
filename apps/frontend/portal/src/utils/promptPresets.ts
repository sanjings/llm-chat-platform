export const PROMPT_PRESET_NAME_MAX_LENGTH = 20;
export const PROMPT_PRESET_CONTENT_MAX_LENGTH = 2000;
export const PROMPT_PRESET_CONTENT_WARN_LENGTH = 1800;
export const PROMPT_PRESET_LIMIT = 20;

export const PROMPT_PRESET_NAME_EMPTY_ERROR = '请输入预设名称';
export const PROMPT_PRESET_NAME_TOO_LONG_ERROR = '预设名称不能超过 20 字';
export const PROMPT_PRESET_NAME_DUPLICATE_ERROR = '已有同名预设，请更换名称';
export const PROMPT_PRESET_CONTENT_EMPTY_ERROR = '提示词正文不能为空';
export const PROMPT_PRESET_CONTENT_OVER_ERROR = '超出 2,000 字上限，请精简后保存';
export const PROMPT_PRESET_LIMIT_ERROR = '个人预设已达 20 条上限，请先删除旧预设后再新建';

export type PromptPresetIdentity = {
  id: string;
  name: string;
};

/** 以 Unicode 字符计数，避免代理对字符在前后端长度判断不一致。 */
export const promptCharLength = (value: string | null | undefined): number => Array.from(value || '').length;

export const validatePromptPresetName = (
  name: string,
  presets: PromptPresetIdentity[],
  editingId: string | null = null
): string => {
  const trimmed = (name || '').trim();
  if (!trimmed) return PROMPT_PRESET_NAME_EMPTY_ERROR;
  if (promptCharLength(trimmed) > PROMPT_PRESET_NAME_MAX_LENGTH) return PROMPT_PRESET_NAME_TOO_LONG_ERROR;
  const duplicated = presets.some((preset) => preset.id !== editingId && preset.name.trim() === trimmed);
  if (duplicated) return PROMPT_PRESET_NAME_DUPLICATE_ERROR;
  return '';
};

export const validatePromptPresetContent = (content: string): string => {
  const trimmed = (content || '').trim();
  if (!trimmed) return PROMPT_PRESET_CONTENT_EMPTY_ERROR;
  if (promptCharLength(trimmed) > PROMPT_PRESET_CONTENT_MAX_LENGTH) return PROMPT_PRESET_CONTENT_OVER_ERROR;
  return '';
};

export const describePromptContentCounter = (content: string) => {
  const length = promptCharLength(content || '');
  const over = length > PROMPT_PRESET_CONTENT_MAX_LENGTH;
  const near = !over && length >= PROMPT_PRESET_CONTENT_WARN_LENGTH;
  return {
    length,
    over,
    near,
    className: over ? 'err' : near ? 'warn' : ''
  };
};
