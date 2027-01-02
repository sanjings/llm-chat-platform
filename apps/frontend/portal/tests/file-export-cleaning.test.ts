import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFileBlocks } from '../src/utils/fileContext.ts';
import {
  cleanUserMessageContent,
  formatFileAttachment,
  formatSessionMarkdown,
  resolveCodeFence
} from '../src/utils/exportMarkdown.ts';

const EMOJI_PATTERN = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

test('动态围栏：按内容最长连续反引号 + 1 生成，至少 3 个', () => {
  assert.equal(resolveCodeFence('plain text'), '```');
  assert.equal(resolveCodeFence('inline `code` only'), '```');
  assert.equal(resolveCodeFence('```ts\nconst a = 1;\n```'), '````');
  assert.equal(resolveCodeFence('````text````'), '`````');
});

test('附件摘要清洗：零 emoji、转义文件名中的 & 与尖括号、折叠 details 源码块', () => {
  const attachment = formatFileAttachment({
    name: 'server-error<&>.log',
    size: 49356,
    content: '2026-12-31 [ERROR] upstream timed out',
    lines: 1204
  });

  assert.doesNotMatch(attachment, EMOJI_PATTERN);
  assert.match(attachment, /^> 附件：server-error&lt;&amp;&gt;\.log（48KB · 1,204 行）/);
  assert.match(attachment, /<summary>查看附件内容：server-error&lt;&amp;&gt;\.log<\/summary>/);
  assert.match(attachment, /```log\n2026-12-31 \[ERROR\] upstream timed out\n```/);
  assert.match(attachment, /<details>/);
  assert.match(attachment, /<\/details>/);
});

test('用户消息文件协议块转换为干净附件与折叠源码块，助手消息原样保留', () => {
  const blocks = buildFileBlocks([
    {
      name: 'server-error.log',
      size: 49356,
      content: '2026-12-31 14:20:01 [ERROR] upstream timed out\n2026-12-31 14:20:02 [WARN] retry 1/3',
      lines: 2
    }
  ]);
  const markdown = formatSessionMarkdown('分析 server-error.log', [
    { role: 'user', content: `排查一下这个报错\n\n${blocks}` },
    {
      role: 'assistant',
      content: '日志显示上游超时。\n\n```text\n<<<FILE name="keep.md">>> 原样保留\n```'
    }
  ]);

  const userSection = markdown.slice(markdown.indexOf('## 用户'), markdown.indexOf('## 助手'));
  const assistantSection = markdown.slice(markdown.indexOf('## 助手'));
  assert.doesNotMatch(userSection, /<<<FILE/);
  assert.doesNotMatch(userSection, /<<<END FILE>>>/);
  assert.doesNotMatch(markdown, EMOJI_PATTERN);

  // 用户正文保留，附件摘要与 details 折叠块紧跟其后
  const questionIndex = markdown.indexOf('排查一下这个报错');
  const summaryIndex = markdown.indexOf('> 附件：server-error.log（48KB · 2 行）');
  assert.ok(questionIndex > 0 && summaryIndex > questionIndex);
  assert.match(markdown, /<summary>查看附件内容：server-error\.log<\/summary>/);
  assert.match(markdown, /```log\n2026-12-31 14:20:01 \[ERROR\] upstream timed out\n/);

  // assistant 消息原样保留（包括其代码块内容）
  const assistantIndex = markdown.indexOf('## 助手');
  assert.ok(assistantIndex > summaryIndex);
  assert.match(markdown, /日志显示上游超时。/);
  assert.match(assistantSection, /<<<FILE name="keep\.md">>> 原样保留/);
});

test('纯文件用户消息与多文件消息均清洗，附件内容包含三反引号时升级围栏', () => {
  const blocks = buildFileBlocks([
    {
      name: 'snippet.ts',
      size: 80,
      content: 'const example = "```inner```";',
      lines: 1
    },
    {
      name: 'notes.md',
      size: 40,
      content: '# note',
      lines: 1
    }
  ]);

  const cleaned = cleanUserMessageContent(blocks);
  assert.doesNotMatch(cleaned, /<<<FILE|<<<END FILE>>>/);
  assert.match(cleaned, /> 附件：snippet\.ts（80B · 1 行）/);
  assert.match(cleaned, /> 附件：notes\.md（40B · 1 行）/);
  assert.match(cleaned, /````ts\nconst example = "```inner```";\n````/);

  const markdown = formatSessionMarkdown('分析 snippet.ts 等 2 个文件', [{ role: 'user', content: blocks }]);
  assert.doesNotMatch(markdown, /<<<FILE/);
  assert.match(markdown, /## 用户\n\n> 附件：snippet\.ts/);
});

test('无文件块的普通用户消息保持原文不改写', () => {
  const original = '普通提问：`const a = "$100"`，含代码围栏\n\n```ts\nconst b = 1;\n```';
  assert.equal(cleanUserMessageContent(original), original);
});
