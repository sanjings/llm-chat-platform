export const MAX_FILE_SIZE = 200 * 1024;
export const MAX_FILES = 3;

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'json',
  'csv',
  'log',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'java',
  'kt',
  'swift',
  'go',
  'rs',
  'rb',
  'php',
  'c',
  'cpp',
  'cc',
  'h',
  'hpp',
  'cs',
  'html',
  'htm',
  'css',
  'scss',
  'less',
  'sass',
  'xml',
  'yaml',
  'yml',
  'toml',
  'ini',
  'conf',
  'env',
  'sh',
  'bash',
  'zsh',
  'fish',
  'ps1',
  'bat',
  'sql',
  'graphql',
  'gql',
  'vue',
  'svelte',
  'astro',
  'txt',
  'rtf',
  'tex'
]);

export type AttachedFile = {
  name: string;
  size: number;
  content: string;
  lines: number;
};

export const isTextFile = (file: File): boolean => {
  const name = file.name.toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop() || '' : '';
  if (ext && TEXT_EXTENSIONS.has(ext)) return true;
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('text/')) return true;
  if (mime === 'application/json' || mime === 'application/xml' || mime === 'application/javascript') return true;
  return false;
};

export const formatSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
};

export const extLabel = (name: string): string => {
  const ext = name.includes('.') ? name.split('.').pop() || '' : '';
  const label = ext.toUpperCase().slice(0, 3);
  return label || 'TXT';
};

export const readFileAsText = (file: File): Promise<AttachedFile> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? '');
      if (content.includes('\u0000')) {
        reject(new Error('binary'));
        return;
      }
      resolve({
        name: file.name,
        size: file.size,
        content,
        lines: content ? content.split(/\r?\n/).length : 0
      });
    };
    reader.onerror = () => reject(new Error('read-error'));
    reader.readAsText(file);
  });

const escapeAttr = (value: string) => value.replace(/"/g, "'");

export const buildFileBlocks = (files: AttachedFile[]): string =>
  files
    .map(
      (file) =>
        `<<<FILE name="${escapeAttr(file.name)}" size="${file.size}" lines="${file.lines}">>>\n${file.content}\n<<<END FILE>>>`
    )
    .join('\n\n');

export type ParsedFile = AttachedFile;

export const parseFileBlocks = (content: string): { files: ParsedFile[]; text: string } => {
  const files: ParsedFile[] = [];
  const regex = /<<<FILE name="([^"]*)" size="(\d*)" lines="(\d*)">>>([\s\S]*?)<<<END FILE>>>/g;
  let match: RegExpExecArray | null;
  let text = content;
  const matches: { full: string }[] = [];
  while ((match = regex.exec(content)) !== null) {
    const name = match[1];
    const size = Number(match[2]) || 0;
    const lines = Number(match[3]) || 0;
    let fileContent = match[4];
    if (fileContent.startsWith('\n')) fileContent = fileContent.slice(1);
    if (fileContent.endsWith('\n')) fileContent = fileContent.slice(0, -1);
    files.push({
      name,
      size,
      content: fileContent,
      lines: lines || (fileContent ? fileContent.split(/\r?\n/).length : 0)
    });
    matches.push({ full: match[0] });
  }
  for (const m of matches) {
    text = text.replace(m.full, '');
  }
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  return { files, text };
};
