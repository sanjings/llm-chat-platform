export type ExportableMessage = {
  role: string;
  content: string;
  reasoning?: string | null;
  createTime?: string;
};

const DEFAULT_EXPORT_TITLE = '未命名对话';
const DEFAULT_FILENAME_BASE = '对话记录';
const MAX_FILENAME_BASE_LENGTH = 80;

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
    const content = (msg.content ?? '').replace(/\r\n/g, '\n').trim();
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
