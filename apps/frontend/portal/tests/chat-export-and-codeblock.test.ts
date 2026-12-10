import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { extractCodeLanguage } from '../src/utils/codeBlock.ts';
import {
  EXPORT_HISTORY_INCOMPLETE_ERROR_MESSAGE,
  EXPORT_HISTORY_LOAD_ERROR_MESSAGE,
  ExportHistoryError,
  formatSessionMarkdown,
  hasExportableMessages,
  loadCompleteExportMessages,
  sanitizeExportFilename
} from '../src/utils/exportMarkdown.ts';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

test('导出文件名兼容中文与特殊字符，并回退默认名', () => {
  assert.equal(sanitizeExportFilename('Vue 3 SSE 流式解析工具封装'), 'Vue 3 SSE 流式解析工具封装.md');
  assert.equal(sanitizeExportFilename('接口设计: A/B*测试? <v2> | 最终版'), '接口设计- A-B-测试- -v2- - 最终版.md');
  assert.equal(sanitizeExportFilename('  已带后缀.MD  '), '已带后缀.md');
  assert.equal(sanitizeExportFilename('///:::***'), '对话记录.md');
  assert.equal(sanitizeExportFilename(''), '对话记录.md');
  assert.equal(sanitizeExportFilename(null), '对话记录.md');
  assert.ok(sanitizeExportFilename('长标题'.repeat(60)).length <= 83);
});

test('空会话与仅含空白占位时判定为不可导出，含正文或思考时可导出', () => {
  assert.equal(hasExportableMessages([]), false);
  assert.equal(hasExportableMessages([{ role: 'assistant', content: '   ' }]), false);
  assert.equal(hasExportableMessages([{ role: 'system', content: 'system prompt' }]), false);
  assert.equal(hasExportableMessages([{ role: 'assistant', content: '', reasoning: '先推理一下' }]), true);
  assert.equal(hasExportableMessages([{ role: 'user', content: '你好' }]), true);
});

test('Markdown 导出保留会话标题、双方时间顺序与代码围栏', () => {
  const md = formatSessionMarkdown('TypeScript 代码示例', [
    { role: 'system', content: 'ignored' },
    { role: 'user', content: '给我一个防抖函数' },
    {
      role: 'assistant',
      reasoning: '先确定泛型签名',
      content: '好的，参考如下代码：\n\n```ts\nexport const debounce = (fn: () => void) => fn;\n```'
    },
    { role: 'assistant', content: '   ' }
  ]);

  assert.match(md, /^# TypeScript 代码示例\n/);
  const userIdx = md.indexOf('## 用户');
  const assistantIdx = md.indexOf('## 助手');
  assert.ok(userIdx > 0 && assistantIdx > userIdx);
  assert.match(md, /> 思考过程[\s\S]*> 先确定泛型签名/);
  assert.match(md, /```ts\nexport const debounce = \(fn: \(\) => void\) => fn;\n```/);
  assert.doesNotMatch(md, /ignored/);
});

test('代码块语言解析兼容带符号语言名，缺失时回退 text', () => {
  assert.equal(extractCodeLanguage('hljs language-typescript'), 'typescript');
  assert.equal(extractCodeLanguage('language-C++'), 'c++');
  assert.equal(extractCodeLanguage('language-objective-c'), 'objective-c');
  assert.equal(extractCodeLanguage('language-c#'), 'c#');
  assert.equal(extractCodeLanguage('hljs'), 'text');
  assert.equal(extractCodeLanguage(undefined), 'text');
});

test('多页历史正常拉全后按时间正序导出', async () => {
  const cursors: Array<string | undefined> = [];
  const messages = await loadCompleteExportMessages(async (cursor) => {
    cursors.push(cursor);
    if (!cursor) {
      return {
        ok: true,
        list: [
          { role: 'user', content: '第二问' },
          { role: 'assistant', content: '第二答' }
        ],
        hasMore: true,
        nextCursor: 'cursor-1'
      };
    }
    return {
      ok: true,
      list: [
        { role: 'user', content: '第一问' },
        { role: 'assistant', content: '第一答' }
      ],
      hasMore: false,
      nextCursor: null
    };
  }, 5);

  assert.deepEqual(cursors, [undefined, 'cursor-1']);
  assert.deepEqual(
    messages.map((item) => item.content),
    ['第一问', '第一答', '第二问', '第二答']
  );
});

test('导出拉取历史遇到接口失败、网络异常或未拉全达到分页上限时直接中断，不静默降级', async () => {
  await assert.rejects(
    () =>
      loadCompleteExportMessages(async (cursor) => {
        if (!cursor) {
          return { ok: true, list: [{ role: 'user', content: '最新页' }], hasMore: true, nextCursor: 'c2' };
        }
        return { ok: false, list: [], hasMore: false };
      }, 5),
    (error: unknown) => error instanceof ExportHistoryError && error.message === EXPORT_HISTORY_LOAD_ERROR_MESSAGE
  );

  await assert.rejects(
    () =>
      loadCompleteExportMessages(async () => {
        throw new Error('network error');
      }, 5),
    (error: unknown) => error instanceof ExportHistoryError && error.message === EXPORT_HISTORY_LOAD_ERROR_MESSAGE
  );

  await assert.rejects(
    () =>
      loadCompleteExportMessages(
        async (cursor) => ({
          ok: true,
          list: [{ role: 'user', content: `page-${cursor || '0'}` }],
          hasMore: true,
          nextCursor: `next-${cursor || '0'}`
        }),
        2
      ),
    (error: unknown) => error instanceof ExportHistoryError && error.message === EXPORT_HISTORY_INCOMPLETE_ERROR_MESSAGE
  );

  const windowTsx = readSource('views/chat/components/Window/index.tsx');
  assert.match(windowTsx, /loadCompleteExportMessages/);
  assert.match(windowTsx, /EXPORT_HISTORY_LOAD_ERROR_MESSAGE/);
  assert.doesNotMatch(windowTsx, /return \[\.\.\.fallback\]/);
});

test('对话顶栏导出、助手操作栏与代码块滚动/主题样式满足约定', () => {
  const windowTsx = readSource('views/chat/components/Window/index.tsx');
  const itemTsx = readSource('views/chat/components/Window/Message/Item.tsx');
  const itemScss = readSource('views/chat/components/Window/Message/item.scss');
  const preBlockTsx = readSource('components/Markdown/PreBlock.tsx');
  const preBlockScss = readSource('components/Markdown/PreBlock.scss');
  const mdScss = readSource('components/Markdown/index.scss');

  // 顶栏导出 Markdown 与空会话禁用提示
  assert.match(windowTsx, /导出 Markdown/);
  assert.match(windowTsx, /当前暂无可导出的对话内容/);
  assert.match(windowTsx, /downloadMarkdownFile/);
  assert.match(windowTsx, /sanitizeExportFilename/);

  // 助手消息支持复制、重新生成、生成中停止
  assert.match(itemTsx, /复制/);
  assert.match(itemTsx, /已复制/);
  assert.match(itemTsx, /重新生成/);
  assert.match(itemTsx, /停止生成/);
  assert.match(itemTsx, /stopSessionStream/);
  assert.match(itemScss, /opacity: 0\.72/);

  // 代码块头部语言标识 + 复制成功反馈 + 横向滚动 + 亮暗主题变量
  assert.match(preBlockTsx, /extractCodeLanguage/);
  assert.match(preBlockTsx, /复制代码/);
  assert.match(preBlockTsx, /已复制/);
  assert.match(preBlockScss, /var\(--code-bg\)/);
  assert.match(preBlockScss, /var\(--code-header-bg\)/);
  assert.match(mdScss, /overflow-x: auto/);
  assert.match(mdScss, /white-space: pre/);
  assert.match(mdScss, /:root\[data-theme='dark'\]/);
});
