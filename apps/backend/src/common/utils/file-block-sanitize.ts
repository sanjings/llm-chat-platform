const FILE_BLOCK_PATTERN = /<<<FILE\b([^>]*)>>>([\s\S]*?)<<<END FILE>>>/g;
const FILE_HEADER_PATTERN = /<<<FILE\b([^>\n]*)(?:>>>)?/g;
const FILE_NAME_PATTERN = /name=(?:"([^"]*)"|'([^']*)')/;
const FILE_OPEN_PATTERN = /<<<FILE\b/;
const FILE_END_PATTERN = /<<<END FILE>>>/g;
const FILE_MARKER_PATTERN = /<<<FILE\b/g;

const sanitizeFileName = (raw: string): string => {
  const name = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return name || '文件';
};

const parseFileName = (attrs: string): string => {
  const matched = attrs.match(FILE_NAME_PATTERN);
  return sanitizeFileName(matched?.[1] ?? matched?.[2] ?? '');
};

const fileSummary = (name: string): string => `[文件：${sanitizeFileName(name)}]`;

/**
 * 剥离前端文件上下文协议块（<<<FILE ...>>> 原文），替换为纯文件名摘要。
 * 残缺孤立头按未闭合文件处理，连同其后内容一并替换，避免原始文件内容泄漏。
 */
export const stripFileBlocksToSummary = (raw: string): string => {
  if (!raw) return '';
  let text = raw.replace(FILE_BLOCK_PATTERN, (_match, attrs: string) => fileSummary(parseFileName(String(attrs))));
  const orphan = FILE_OPEN_PATTERN.exec(text);
  if (orphan && orphan.index !== undefined) {
    const tail = text.slice(orphan.index);
    const fileNames = [...tail.matchAll(FILE_HEADER_PATTERN)].map((match) => parseFileName(String(match[1])));
    const summary = fileNames.length ? fileNames.map(fileSummary).join(' ') : fileSummary('文件');
    text = `${text.slice(0, orphan.index)}${summary}`;
  }
  return text.replace(FILE_END_PATTERN, '').replace(FILE_MARKER_PATTERN, '');
};
