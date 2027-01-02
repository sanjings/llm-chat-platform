import { formatSize, parseFileBlocks, type ParsedFile } from './fileContext.ts';

export type ExportableMessage = {
  role: string;
  content: string;
  reasoning?: string | null;
  createTime?: string;
};

const DEFAULT_EXPORT_TITLE = '未命名对话';
const DEFAULT_FILENAME_BASE = '对话记录';
const MAX_FILENAME_BASE_LENGTH = 80;
export const DEFAULT_MAX_EXPORT_PAGES = 50;
export const EXPORT_HISTORY_LOAD_ERROR_MESSAGE = '加载完整历史失败，请稍后重试';
export const EXPORT_HISTORY_INCOMPLETE_ERROR_MESSAGE = '加载完整历史失败：会话记录超出单次导出页数上限，请稍后重试';

export class ExportHistoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportHistoryError';
  }
}

export type SessionMessagesPageResult = {
  ok: boolean;
  list: ExportableMessage[];
  hasMore: boolean;
  nextCursor?: string | null;
};

/**
 * 分页拉取完整会话历史并按时间正序合并。
 * 任一页失败、游标缺失或达到分页上限但仍有下一页时直接抛错中断导出，禁止静默降级。
 */
export const loadCompleteExportMessages = async (
  fetchPage: (cursor?: string) => Promise<SessionMessagesPageResult>,
  maxPages = DEFAULT_MAX_EXPORT_PAGES
): Promise<ExportableMessage[]> => {
  let cursor: string | undefined;
  let collected: ExportableMessage[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    let result: SessionMessagesPageResult;
    try {
      result = await fetchPage(cursor);
    } catch {
      throw new ExportHistoryError(EXPORT_HISTORY_LOAD_ERROR_MESSAGE);
    }
    if (!result.ok) {
      throw new ExportHistoryError(EXPORT_HISTORY_LOAD_ERROR_MESSAGE);
    }
    collected = [...result.list, ...collected];
    if (!result.hasMore) {
      return collected;
    }
    const nextCursor = typeof result.nextCursor === 'string' ? result.nextCursor.trim() : '';
    if (!nextCursor) {
      throw new ExportHistoryError(EXPORT_HISTORY_LOAD_ERROR_MESSAGE);
    }
    cursor = nextCursor;
  }
  throw new ExportHistoryError(EXPORT_HISTORY_INCOMPLETE_ERROR_MESSAGE);
};

/** 是否存在至少一条可导出的对话内容（用户或助手的非空正文/思考）。 */
export const hasExportableMessages = (messages: readonly ExportableMessage[]): boolean =>
  messages.some(
    (msg) => (msg.role === 'user' || msg.role === 'assistant') && Boolean(msg.content?.trim() || msg.reasoning?.trim())
  );

/**
 * 生成跨平台安全且兼容中文与特殊字符的 .md 文件名。
 * 替换路径分隔符与 Windows/macOS 非法字符，保留中文、字母、数字与常见分隔符。
 */
export const sanitizeExportFilename = (title?: string | null): string => {
  const withoutExt = (title ?? '').trim().replace(/\.md$/i, '');
  const sanitized = withoutExt
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/-{2,}/g, '-')
    .replace(/^[\s.-]+|[\s.-]+$/g, '')
    .slice(0, MAX_FILENAME_BASE_LENGTH)
    .replace(/^[\s.-]+|[\s.-]+$/g, '');

  return `${sanitized || DEFAULT_FILENAME_BASE}.md`;
};

const formatRoleHeading = (role: string): string => (role === 'user' ? '用户' : '助手');

const escapeHtmlText = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 取内容中最长连续反引号数量 + 1（至少 3 个），保证动态围栏不被附件内容中的反引号截断。 */
export const resolveCodeFence = (content: string): string => {
  let longest = 0;
  let current = 0;
  for (const char of content) {
    if (char === '`') {
      current += 1;
      if (current > longest) longest = current;
    } else {
      current = 0;
    }
  }
  return '`'.repeat(Math.max(3, longest + 1));
};

const resolveFenceLanguage = (name: string): string => {
  const ext = name.includes('.') ? (name.split('.').pop() || '').toLowerCase() : '';
  return /^[a-z0-9+#-]+$/.test(ext) ? ext : 'text';
};

export const formatFileAttachment = (file: ParsedFile): string => {
  const escapedName = escapeHtmlText(file.name);
  const lineCount = file.lines || (file.content ? file.content.split(/\r?\n/).length : 0);
  const lines = lineCount.toLocaleString('en-US');
  const fence = resolveCodeFence(file.content);
  return [
    `> 附件：${escapedName}（${formatSize(file.size)} · ${lines} 行）`,
    '',
    '<details>',
    `<summary>查看附件内容：${escapedName}</summary>`,
    '',
    `${fence}${resolveFenceLanguage(file.name)}`,
    file.content,
    fence,
    '</details>'
  ].join('\n');
};

/** 仅清洗用户消息中的文件协议块：转换为可读附件摘要与折叠源码块，保留用户提问正文。 */
export const cleanUserMessageContent = (content: string): string => {
  const { files, text } = parseFileBlocks(content);
  if (!files.length) return content;
  const parts: string[] = [];
  if (text) parts.push(text);
  for (const file of files) {
    parts.push(formatFileAttachment(file));
  }
  return parts.join('\n\n');
};

const quoteLines = (text: string): string =>
  text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');

/**
 * 将会话标题与按时间顺序排列的双方消息格式化为结构清晰的 UTF-8 Markdown 文本，
 * 原样保留消息中的代码围栏与 Markdown 语法。
 */
export const formatSessionMarkdown = (
  title: string | null | undefined,
  messages: readonly ExportableMessage[]
): string => {
  const heading = (title ?? '').trim() || DEFAULT_EXPORT_TITLE;
  const blocks: string[] = [`# ${heading}`];

  for (const msg of messages) {
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    const rawContent = (msg.content ?? '').replace(/\r\n/g, '\n').trim();
    const content = msg.role === 'user' ? cleanUserMessageContent(rawContent) : rawContent;
    const reasoning = (msg.reasoning ?? '').replace(/\r\n/g, '\n').trim();
    if (!content && !reasoning) continue;

    const parts: string[] = [`## ${formatRoleHeading(msg.role)}`];
    if (msg.role === 'assistant' && reasoning) {
      parts.push(`> 思考过程\n>\n${quoteLines(reasoning)}`);
    }
    if (content) {
      parts.push(content);
    }
    blocks.push(parts.join('\n\n'));
  }

  return `${blocks.join('\n\n---\n\n')}\n`;
};

/** 触发浏览器下载 UTF-8 编码的 Markdown 文件。 */
export const downloadMarkdownFile = (filename: string, markdown: string) => {
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
};
