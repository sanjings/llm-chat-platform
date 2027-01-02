const CURRENCY_AMOUNT = /^\d[\d,]*(?:\.\d+)?/;
const MATH_OPERATOR = /^[+\-*/=<>^_|\\%]$/;
const SENTENCE_PUNCTUATION = /^[,.;:!?，。；：！？、）)\]}"'”’。】》]$/;
const CURRENCY_CHAIN_AFTER = /^\s*[-~–—=+]\s*\$\d/;
const CURRENCY_UNIT_AFTER = /^(?:(?:美元|美金|元|刀|万|亿)|[kKMB])(?=$|[\s,.;:!?，。；：！？、）)\]}"'”’。】》/\\])/;

type Segment = { text: string; code: boolean };

const splitFencedCode = (markdown: string): Segment[] => {
  const lines = markdown.split('\n');
  const segments: Segment[] = [];
  let buffer: string[] = [];
  let fence: { char: string; len: number } | null = null;

  const flush = (code: boolean) => {
    if (buffer.length) segments.push({ text: buffer.join('\n'), code });
    buffer = [];
  };

  for (const line of lines) {
    if (fence) {
      buffer.push(line);
      const closing = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (closing && closing[1][0] === fence.char && closing[1].length >= fence.len) {
        flush(true);
        fence = null;
      }
      continue;
    }

    const opening = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (opening && !(opening[1][0] === '`' && opening[2].includes('`'))) {
      flush(false);
      fence = { char: opening[1][0], len: opening[1].length };
      buffer.push(line);
      continue;
    }

    buffer.push(line);
  }

  flush(fence !== null);
  return segments;
};

const splitInlineCode = (text: string): Segment[] => {
  const segments: Segment[] = [];
  let cursor = 0;
  let plainStart = 0;

  while (cursor < text.length) {
    if (text[cursor] !== '`') {
      cursor += 1;
      continue;
    }
    let runEnd = cursor;
    while (runEnd < text.length && text[runEnd] === '`') runEnd += 1;
    const runLength = runEnd - cursor;

    let search = runEnd;
    let closingEnd = -1;
    while (search < text.length) {
      if (text[search] !== '`') {
        search += 1;
        continue;
      }
      let end = search;
      while (end < text.length && text[end] === '`') end += 1;
      if (end - search === runLength) {
        closingEnd = end;
        break;
      }
      search = end;
    }

    if (closingEnd === -1) {
      cursor = runEnd;
      continue;
    }

    if (cursor > plainStart) segments.push({ text: text.slice(plainStart, cursor), code: false });
    segments.push({ text: text.slice(cursor, closingEnd), code: true });
    cursor = closingEnd;
    plainStart = cursor;
  }

  if (plainStart < text.length) segments.push({ text: text.slice(plainStart), code: false });
  return segments;
};

const convertLatexDelimiters = (text: string): string =>
  text
    .replace(/\\\[([\s\S]+?)\\\]/g, (_match, inner: string) => `\n$$\n${inner.trim()}\n$$\n`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_match, inner: string) => `$${inner.trim()}$`)
    // remark-math 会把单行 $$...$$ 当作行内公式，这里统一规范化为块级公式以便展示模式与横向滚动生效
    .replace(/\$\$([^\n$]+?)\$\$/g, (_match, inner: string) => `\n$$\n${inner.trim()}\n$$\n`);

const isCurrencyAmount = (after: string): boolean => {
  if (!after) return true;
  if (CURRENCY_CHAIN_AFTER.test(after) || CURRENCY_UNIT_AFTER.test(after)) return true;
  const first = after[0];
  if (MATH_OPERATOR.test(first) || first === '$') return false;

  if (/\s/.test(first)) {
    const trimmed = after.replace(/^\s+/, '');
    if (!trimmed) return true;
    if (MATH_OPERATOR.test(trimmed[0]) || trimmed[0] === '$') return false;
    return true;
  }

  if (SENTENCE_PUNCTUATION.test(first)) return true;

  // 紧跟字母/汉字（如 $2x$ 数学变量）视为公式，不转义
  if (/[A-Za-z\u4e00-\u9fff]/.test(first)) return false;

  return true;
};

const protectCurrency = (text: string): string => {
  let result = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char !== '$') {
      result += char;
      continue;
    }
    if (index > 0 && text[index - 1] === '\\') {
      result += char;
      continue;
    }
    const rest = text.slice(index + 1);
    const amount = rest.match(CURRENCY_AMOUNT);
    if (!amount) {
      result += char;
      continue;
    }
    const after = rest.slice(amount[0].length);
    result += isCurrencyAmount(after) ? '\\$' : char;
  }
  return result;
};

/**
 * 在 Markdown 交给 remark-math 前做预处理：
 * 1. 跳过围栏代码块与行内代码，避免修改代码内容；
 * 2. 兼容 \[...\] 与 \(...\) 定界符；
 * 3. 对货币金额（如 $100 and $200、$12.50）的美元符号转义，避免被误判为行内公式。
 */
export const preprocessMath = (markdown: string): string => {
  if (!markdown) return markdown;
  const normalized = markdown.replace(/\r\n?/g, '\n');
  return splitFencedCode(normalized)
    .map((segment) => {
      if (segment.code) return segment.text;
      return splitInlineCode(segment.text)
        .map((part) => (part.code ? part.text : protectCurrency(convertLatexDelimiters(part.text))))
        .join('');
    })
    .join('\n');
};
