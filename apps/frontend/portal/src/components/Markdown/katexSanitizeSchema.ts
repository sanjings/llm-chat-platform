import { defaultSchema, type Options } from 'rehype-sanitize';

const katexClassNamePatterns: (string | RegExp)[] = [
  /^katex($|-)/,
  /^m(ath|ord|bin|rel|open|close|punct|inner|space|op|table|tr|td|in)$/,
  /^(vlist|strut|sized|delimsizing|delim-size|nulldelimiter|pstrut|arraycolsep|vertical-separator|col-align|cols-align|newline|atom|base|cjk_fallback|hangul_fallback|large-op|op-limits|frac-line|overline|underline|sqrt|rule|hide-tail|root|svg-align|boxpadding|accent|accentbody|accent-body|tag|leqno|fleqn|reset-size\d+|size\d+|mtight|tight|text|mathrm|mathit|mathbf|mathnormal)/,
  'math',
  'math-display'
];

const katexTagNames = [
  'math',
  'semantics',
  'annotation',
  'mrow',
  'mi',
  'mn',
  'mo',
  'ms',
  'mtext',
  'mspace',
  'mfrac',
  'msqrt',
  'mroot',
  'msup',
  'msub',
  'msubsup',
  'munder',
  'mover',
  'munderover',
  'mtable',
  'mtr',
  'mtd',
  'mpadded',
  'menclose',
  'mstyle',
  'mglyph',
  'merror'
];

const defaultAttributes = defaultSchema.attributes ?? {};
const defaultSpanAttributes = defaultAttributes.span ?? [];
const defaultGlobalAttributes = defaultAttributes['*'] ?? [];

export const katexSanitizeSchema: Options = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), ...katexTagNames],
  attributes: {
    ...defaultAttributes,
    span: [...defaultSpanAttributes, ['className', ...katexClassNamePatterns]],
    div: [...(defaultAttributes.div ?? []), ['className', ...katexClassNamePatterns]],
    math: ['display', 'xmlns'],
    mi: ['mathvariant'],
    mn: ['mathvariant'],
    mo: ['mathvariant', 'stretchy', 'fence', 'separator', 'lspace', 'rspace', 'minsize', 'maxsize'],
    mspace: ['width', 'height', 'depth'],
    annotation: ['encoding'],
    mstyle: ['displaystyle', 'scriptlevel'],
    mfrac: ['linethickness'],
    munder: ['accentunder'],
    mover: ['accent'],
    mtable: ['columnalign', 'rowspacing', 'columnspacing'],
    mtd: ['columnalign'],
    '*': defaultGlobalAttributes
  }
};
