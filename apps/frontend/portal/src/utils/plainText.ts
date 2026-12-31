/** 将 Markdown 文本转换为去除语法标记的纯文本（保留代码缩进）。 */
export const stripMarkdownToPlainText = (markdown: string): string => {
  if (!markdown) return '';
  let text = markdown.replace(/\r\n/g, '\n');
  text = text.replace(/```[^\n]*\n([\s\S]*?)```/g, (_match, code: string) => code);
  text = text.replace(/```([\s\S]*?)```/g, (_match, code: string) => code);
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  text = text.replace(/^#{1,6}\s+/gm, '');
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/__([^_]+)__/g, '$1');
  text = text.replace(/\*([^*]+)\*/g, '$1');
  text = text.replace(/_([^_]+)_/g, '$1');
  text = text.replace(/~~([^~]+)~~/g, '$1');
  text = text.replace(/^>\s?/gm, '');
  text = text.replace(/^(\s*)[-*+]\s+/gm, '$1');
  text = text.replace(/^(\s*)\d+\.\s+/gm, '$1');
  text = text.replace(/^[-*_]{3,}\s*$/gm, '');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim();
};

export const toPlainText = stripMarkdownToPlainText;
export const stripMarkdown = stripMarkdownToPlainText;
export const markdownToPlainText = stripMarkdownToPlainText;
export const SHARE_CARD_MAX_CHARS = 600;

export const truncateForShareCard = (text: string, maxChars = SHARE_CARD_MAX_CHARS): string => {
  const plain = stripMarkdownToPlainText(text);
  if (plain.length <= maxChars) return plain;
  return `${plain.slice(0, maxChars)}\n\n…内容已截断`;
};
