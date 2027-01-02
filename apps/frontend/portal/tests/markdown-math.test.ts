import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown, { type Options } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { preprocessMath } from '../src/utils/mathPreprocess.ts';
import { katexSanitizeSchema } from '../src/components/Markdown/katexSanitizeSchema.ts';
import { resolveMermaidDisplay } from '../src/components/Markdown/mermaidState.ts';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

const remarkPlugins: NonNullable<Options['remarkPlugins']> = [remarkGfm, [remarkMath, { singleDollarTextMath: true }]];
const rehypePlugins: NonNullable<Options['rehypePlugins']> = [
  [rehypeSanitize, katexSanitizeSchema],
  [rehypeKatex, { throwOnError: false, strict: 'ignore', trust: false }],
  rehypeHighlight
];

const renderMarkdown = (markdown: string): string =>
  renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins, rehypePlugins }, preprocessMath(markdown)));

test('货币金额防误判：$100 and $200、$12.50 转义，真实公式保持不变', () => {
  assert.equal(preprocessMath('价格 $100 and $200，折扣 $12.50。'), '价格 \\$100 and \\$200，折扣 \\$12.50。');
  assert.equal(preprocessMath('预算 $1,234.56 与 ($5) 对比'), '预算 \\$1,234.56 与 (\\$5) 对比');
  assert.equal(
    preprocessMath('区间 $12.50 - $3.00，合计 $100 - $20 = $80'),
    '区间 \\$12.50 - \\$3.00，合计 \\$100 - \\$20 = \\$80'
  );
  assert.equal(preprocessMath('价格 $100元，年薪 $50k，涨了 $20美元'), '价格 \\$100元，年薪 \\$50k，涨了 \\$20美元');
  assert.equal(preprocessMath('$100–$200、$100~$200、$100—$200'), '\\$100–\\$200、\\$100~\\$200、\\$100—\\$200');
  assert.equal(preprocessMath('$x^2 + y^2$'), '$x^2 + y^2$');
  assert.equal(preprocessMath('$2x + 3 = 5$'), '$2x + 3 = 5$');
  assert.equal(preprocessMath('$3.14 \\times 2$'), '$3.14 \\times 2$');
  assert.equal(preprocessMath('$100 + y = 200$'), '$100 + y = 200$');
  assert.equal(preprocessMath('$$\n\\frac{1}{2}\n$$'), '$$\n\\frac{1}{2}\n$$');
  assert.equal(preprocessMath('$$\\frac{1}{2}$$'), '\n$$\n\\frac{1}{2}\n$$\n');
});

test('围栏代码块与行内代码内的 $ 和定界符不做处理，兼容 \\[...\\] 与 \\(...\\)', () => {
  const fenced = '```ts\nconst text = "$100 and $200";\nconst m = "\\\\(x\\\\)";\n```';
  assert.equal(preprocessMath(fenced), fenced);
  assert.equal(preprocessMath('~~~\n$100 and $200\n~~~'), '~~~\n$100 and $200\n~~~');
  assert.equal(preprocessMath('行内 `$100 and $200` 不变'), '行内 `$100 and $200` 不变');
  assert.equal(preprocessMath('行内 `\\\\(x\\\\)` 不变'), '行内 `\\\\(x\\\\)` 不变');

  assert.match(preprocessMath('块级 \\[x^2 + y^2\\]'), /\$\$\nx\^2 \+ y\^2\n\$\$/);
  assert.equal(preprocessMath('行内 \\(a + b\\) 公式'), '行内 $a + b$ 公式');
});

test('渲染管线：H5/PC 公式渲染、货币原样展示与 XSS 负载清洗', () => {
  const inline = renderMarkdown('当 $a^2 + b^2 = c^2$ 时成立');
  assert.match(inline, /class="katex"/);
  assert.doesNotMatch(inline, /class="katex-display"/);

  const block = renderMarkdown('$$\\frac{1}{2}$$');
  assert.match(block, /class="katex-display"/);

  const multilineBlock = renderMarkdown('$$\n\\frac{1}{2}\n$$');
  assert.match(multilineBlock, /class="katex-display"/);

  const currency = renderMarkdown('预算 $100 and $200，折扣 $12.50。');
  assert.match(currency, /\$100 and \$200/);
  assert.match(currency, /\$12\.50/);
  assert.doesNotMatch(currency, /class="katex"/);

  const currencyRange = renderMarkdown('区间 $12.50 - $3.00，合计 $100 - $20 = $80，单价 $100元，年薪 $50k');
  assert.doesNotMatch(currencyRange, /class="katex"/);
  assert.doesNotMatch(currencyRange, /katex-error/);
  assert.match(currencyRange, /\$12\.50 - \$3\.00/);
  assert.match(currencyRange, /\$100元/);
  assert.match(currencyRange, /\$50k/);

  const mathFormula = renderMarkdown('$2x + 3 = 5$ 与 $3.14 \\times 2$ 与 $100 + y = 200$');
  assert.match(mathFormula, /class="katex"/);
  assert.doesNotMatch(mathFormula, /katex-error/);

  const latexDelimiters = renderMarkdown('块级 \\[E = mc^2\\] 与行内 \\(a + b\\)');
  assert.match(latexDelimiters, /class="katex-display"/);
  assert.match(latexDelimiters, /class="katex"/);

  const malicious = renderMarkdown(
    '$x$ <script>alert(1)</script> <img src=x onerror="alert(1)"> [click](javascript:alert(1)) <iframe src="https://evil.example"></iframe>'
  );
  assert.doesNotMatch(malicious, /<script/i);
  assert.doesNotMatch(malicious, /onerror/i);
  assert.doesNotMatch(malicious, /javascript:/i);
  assert.doesNotMatch(malicious, /<iframe/i);
});

test('KaTeX 清洗白名单仅放行必需标签与 math 类名，禁止 script/iframe 与事件属性', () => {
  const tags = katexSanitizeSchema.tagNames ?? [];
  assert.ok(tags.includes('math'));
  assert.ok(tags.includes('semantics'));
  assert.ok(tags.includes('mfrac'));
  assert.ok(!tags.includes('script'));
  assert.ok(!tags.includes('iframe'));
  assert.ok(!tags.includes('style'));

  const attributes = katexSanitizeSchema.attributes ?? {};
  const entries = Object.values(attributes).flat() as (string | unknown[])[];
  for (const entry of entries) {
    const key = Array.isArray(entry) ? entry[0] : entry;
    if (typeof key !== 'string') continue;
    assert.doesNotMatch(key, /^on/i);
    assert.notEqual(key.toLowerCase(), 'style');
  }
  const spanAttributes = attributes.span ?? [];
  const classNameEntry = spanAttributes.find((entry) => Array.isArray(entry) && entry[0] === 'className');
  assert.ok(classNameEntry, 'span 应放行 KaTeX class 名');
  const allowedSpanClasses = Array.isArray(classNameEntry) ? classNameEntry.slice(1) : [];
  assert.ok(
    allowedSpanClasses.some((value) => (value instanceof RegExp ? value.source.includes('katex') : value === 'katex'))
  );
});

test('Markdown 管线插件顺序、KaTeX CSS、Mermaid 真懒加载与 vite 分包兜底满足约定', () => {
  const markdownSource = readSource('components/Markdown/index.tsx');
  const preBlockSource = readSource('components/Markdown/PreBlock.tsx');
  const mermaidSource = readSource('components/Markdown/MermaidBlock.tsx');
  const itemSource = readSource('views/chat/components/Window/Message/Item.tsx');
  const viteConfig = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
  const mdScss = readSource('components/Markdown/index.scss');
  const preBlockScss = readSource('components/Markdown/PreBlock.scss');

  // 插件顺序与安全参数
  assert.match(markdownSource, /import 'katex\/dist\/katex\.min\.css'/);
  assert.match(markdownSource, /remarkGfm,\s*\[remarkMath,\s*\{ singleDollarTextMath: true \}/);
  const sanitizeIndex = markdownSource.indexOf('[rehypeSanitize, katexSanitizeSchema]');
  const katexIndex = markdownSource.indexOf("strict: 'ignore', trust: false");
  const highlightIndex = markdownSource.indexOf('rehypeHighlight\n]');
  assert.ok(sanitizeIndex > 0 && katexIndex > sanitizeIndex && highlightIndex > katexIndex);
  assert.match(markdownSource, /throwOnError: false/);

  // streaming 透传
  assert.match(markdownSource, /<PreBlock \{\.\.\.props\} streaming=\{streaming\} \/>/);
  assert.match(preBlockSource, /streaming = false/);
  assert.match(preBlockSource, /<MermaidBlock code=\{codeText\} streaming=\{streaming\} \/>/);
  assert.match(itemSource, /<Markdown streaming=\{generating\}>/);

  // Mermaid 懒加载、安全配置与异常回退
  assert.match(mermaidSource, /await import\('mermaid'\)/);
  assert.doesNotMatch(preBlockSource, /from 'mermaid'/);
  assert.doesNotMatch(markdownSource, /from 'mermaid'/);
  assert.doesNotMatch(itemSource, /from 'mermaid'/);
  assert.match(mermaidSource, /startOnLoad: false/);
  assert.match(mermaidSource, /securityLevel: 'strict'/);
  assert.match(mermaidSource, /suppressErrorRendering: true/);
  assert.match(mermaidSource, /theme: resolvedTheme === 'dark' \? 'dark' : 'default'/);
  assert.match(mermaidSource, /图表语法有误，已展示源码/);
  assert.match(mermaidSource, /图表引擎加载失败，已回退展示源码/);
  assert.match(mermaidSource, /重试渲染/);
  assert.match(mermaidSource, /生成中/);
  assert.match(mermaidSource, /复制源码/);
  assert.match(mermaidSource, /document\.getElementById\(key\)\?\.remove\(\)/);

  // 样式：超长公式与图表容器横向滚动
  assert.match(mdScss, /\.katex-display/);
  assert.match(mdScss, /overflow-x: auto/);
  assert.match(preBlockScss, /\.mmd-canvas/);
  assert.doesNotMatch(preBlockScss, /min-width: 560px/);

  // Mermaid 流式结束自动从源码切回图表，不依赖 effect 同步 setState
  assert.match(mermaidSource, /useState<MermaidView>\('chart'\)/);
  assert.match(mermaidSource, /const effectiveStatus: MermaidStatus = streaming \? 'idle' : status;/);
  assert.doesNotMatch(mermaidSource, /setStatus\('idle'\)/);
  assert.doesNotMatch(mermaidSource, /streaming\) \{\s*setSvg\(''\)/);
  assert.match(mermaidSource, /resolveMermaidDisplay\(/);

  // vite 兜底返回 null，禁止 common-vendor 兜底打包 mermaid
  assert.match(viteConfig, /return null;/);
  assert.doesNotMatch(viteConfig, /common-vendor/);
  assert.doesNotMatch(viteConfig, /['"]mermaid['"]/);
});

test('Mermaid 流式结束（streaming: true -> false）后按默认图表视图自动渲染', () => {
  const streaming = resolveMermaidDisplay({ streaming: true, status: 'ready', view: 'chart', svg: '<svg />' });
  assert.equal(streaming.effectiveStatus, 'idle');
  assert.equal(streaming.activeView, 'code');
  assert.equal(streaming.showChart, false);
  assert.equal(streaming.chartDisabled, true);

  const loadingAfterStream = resolveMermaidDisplay({
    streaming: false,
    status: 'loading',
    view: 'chart',
    svg: ''
  });
  assert.equal(loadingAfterStream.effectiveStatus, 'loading');
  assert.equal(loadingAfterStream.activeView, 'chart');
  assert.equal(loadingAfterStream.showChart, false);
  assert.equal(loadingAfterStream.showChartLoading, true);

  const readyAfterStream = resolveMermaidDisplay({
    streaming: false,
    status: 'ready',
    view: 'chart',
    svg: '<svg />'
  });
  assert.equal(readyAfterStream.effectiveStatus, 'ready');
  assert.equal(readyAfterStream.activeView, 'chart');
  assert.equal(readyAfterStream.showChart, true);
  assert.equal(readyAfterStream.showChartLoading, false);
  assert.equal(readyAfterStream.chartDisabled, false);

  const switchedToCode = resolveMermaidDisplay({
    streaming: false,
    status: 'ready',
    view: 'code',
    svg: '<svg />'
  });
  assert.equal(switchedToCode.activeView, 'code');
  assert.equal(switchedToCode.showChart, false);

  const syntaxError = resolveMermaidDisplay({
    streaming: false,
    status: 'syntax-error',
    view: 'chart',
    svg: ''
  });
  assert.equal(syntaxError.activeView, 'code');
  assert.equal(syntaxError.errorState, true);
  assert.equal(syntaxError.showChart, false);
});
