export const SESSION_TITLE_MAX_LENGTH = 20;
export const DEFAULT_SESSION_TITLE = '新对话';

const FILE_BLOCK_PATTERN = /<<<FILE\b([^>]*)>>>([\s\S]*?)<<<END FILE>>>/g;
const FILE_HEADER_PATTERN = /<<<FILE\b([^>\n]*)(?:>>>)?/g;
const FILE_OPEN_PATTERN = /<<<FILE\b/;
const FILE_END_PATTERN = /<<<END FILE>>>/g;
const FILE_NAME_PATTERN = /name=(?:"([^"]*)"|'([^']*)')/;

const sanitizeText = (value: string): string =>
  value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const sanitizeFileName = (value: string): string => sanitizeText(value.replace(/[<>]/g, ' '));

const truncateChars = (value: string, maxLength: number): string =>
  Array.from(value).slice(0, Math.max(0, maxLength)).join('').trim();

const parseFileName = (attrs: string): string => {
  const matched = attrs.match(FILE_NAME_PATTERN);
  return (matched?.[1] ?? matched?.[2] ?? '').trim();
};

/** 剥离文件协议块与残缺孤立头，同时收集文件名列表。 */
export const stripFileBlocks = (raw: string): { text: string; fileNames: string[] } => {
  const fileNames: string[] = [];
  let text = raw.replace(FILE_BLOCK_PATTERN, (_match, attrs: string) => {
    fileNames.push(parseFileName(String(attrs)));
    return '';
  });
  // 残缺孤立头或截断文件头：其后内容按未闭合文件正文处理，一并剥离，避免泄漏到标题。
  const orphanMatch = FILE_OPEN_PATTERN.exec(text);
  if (orphanMatch && orphanMatch.index !== undefined) {
    const tail = text.slice(orphanMatch.index);
    for (const match of tail.matchAll(FILE_HEADER_PATTERN)) {
      fileNames.push(parseFileName(String(match[1])));
    }
    text = text.slice(0, orphanMatch.index);
  }
  text = text.replace(FILE_END_PATTERN, '');
  return { text, fileNames };
};

const pickFirstBodyLine = (text: string): string => {
  for (const line of text.split(/\r?\n/)) {
    const cleaned = sanitizeText(line);
    if (cleaned) return cleaned;
  }
  return '';
};

/**
 * 由首条消息生成会话标题：
 * 1. 有正文：取正文首个非空行，最多 20 字；
 * 2. 仅发送文件：单文件生成「分析 <文件名>」，多文件生成「分析 <首文件名> 等 N 个文件」（截断首名以保留后缀并控制在 20 字内）；
 * 3. 全空：新对话。
 */
export const deriveSessionTitle = (firstMsg?: string | null, maxLength = SESSION_TITLE_MAX_LENGTH): string => {
  const raw = (firstMsg ?? '').replace(/\r\n?/g, '\n');
  const { text, fileNames } = stripFileBlocks(raw);

  const bodyLine = pickFirstBodyLine(text);
  if (bodyLine) {
    return truncateChars(bodyLine, maxLength) || DEFAULT_SESSION_TITLE;
  }

  if (!fileNames.length) {
    return DEFAULT_SESSION_TITLE;
  }

  const rawFirstName = fileNames.find((name) => name.trim()) || '文件';
  const firstName = sanitizeFileName(rawFirstName) || '文件';

  if (fileNames.length === 1) {
    return truncateChars(`分析 ${firstName}`, maxLength) || DEFAULT_SESSION_TITLE;
  }

  const prefix = '分析 ';
  const suffix = ` 等 ${fileNames.length} 个文件`;
  const nameBudget = maxLength - Array.from(prefix).length - Array.from(suffix).length;
  const shortName = nameBudget > 0 ? truncateChars(firstName, nameBudget) || '文件' : '';
  const title = `${prefix}${shortName}${suffix}`;
  return Array.from(title).length <= maxLength ? title : truncateChars(title, maxLength);
};
