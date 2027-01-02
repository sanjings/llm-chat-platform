import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEMO_EMPTY_SESSION_TITLE, DEMO_SESSIONS, findDemoSession } from '../src/views/demo/demoFixtures.ts';
import {
  buildDemoReplyText,
  cloneDemoMessages,
  DEMO_DEFAULT_PROMPT,
  demoStreamCharCount,
  getDemoInitialMessages,
  sliceDemoStream
} from '../src/views/demo/demoStream.ts';

test('演示数据包含 3 组精选会话，覆盖思考链、KaTeX 公式、Mermaid 图表与代码块', () => {
  assert.equal(DEMO_SESSIONS.length, 3);
  assert.deepEqual(
    DEMO_SESSIONS.map((session) => session.title),
    ['多模型接力与思考链', 'KaTeX 公式与 Mermaid 图表', '本地代码文件与系统预设']
  );
  const allMessages = DEMO_SESSIONS.flatMap((session) => session.messages);
  assert.equal(
    allMessages.some((message) => message.role === 'assistant' && Boolean(message.reasoning)),
    true
  );
  assert.equal(
    allMessages.some((message) => message.role === 'assistant' && Boolean(message.modelId)),
    true
  );
  const contents = allMessages.map((message) => message.content).join('\n');
  assert.match(contents, /\$\$[\s\S]*\\sum/);
  assert.match(contents, /```mermaid\n/);
  assert.match(contents, /```ts\n/);
  assert.equal(DEMO_SESSIONS[2].systemPreset, '代码审查');
  assert.equal(findDemoSession('demo-math-mermaid')?.title, 'KaTeX 公式与 Mermaid 图表');
  assert.equal(findDemoSession('missing'), undefined);
  assert.equal(DEMO_EMPTY_SESSION_TITLE, '新演示对话');
});

test('演示本地模拟回复只含示例内容、清理输入标签且不依赖后端', () => {
  const reply = buildDemoReplyText('请 <b>演示</b> 一次\n本地流式回复', '多模型接力与思考链');
  assert.match(reply, /本地演示模式/);
  assert.match(reply, /当前示例会话：多模型接力与思考链/);
  assert.match(reply, /请 ＜b＞演示＜\/b＞ 一次 本地流式回复/);
  assert.match(reply, /停止生成/);
  assert.match(reply, /Esc/);
  assert.equal(DEMO_DEFAULT_PROMPT.length > 0, true);
  const fallbackReply = buildDemoReplyText('   ', '空会话');
  assert.match(fallbackReply, /请演示一次本地模拟流式回复/);
  assert.equal(reply.includes('/api/'), false);
});

test('演示流式切片按字符（码点）输出，停止时保留已输出内容，复制数据互不共享引用', () => {
  const text = '你好A😀B';
  assert.equal(demoStreamCharCount(text), 5);
  assert.equal(sliceDemoStream(text, 0), '');
  assert.equal(sliceDemoStream(text, 1), '你');
  assert.equal(sliceDemoStream(text, 3), '你好A');
  assert.equal(sliceDemoStream(text, 4), '你好A😀');
  assert.equal(sliceDemoStream(text, 99), text);
  assert.equal(sliceDemoStream(text, -1), '');

  const session = DEMO_SESSIONS[0];
  const cloned = getDemoInitialMessages(session);
  assert.deepEqual(cloned, session.messages);
  assert.notEqual(cloned[0], session.messages[0]);
  cloned[0].content = '修改副本';
  assert.notEqual(session.messages[0].content, '修改副本');
  assert.deepEqual(getDemoInitialMessages(null), []);
  assert.deepEqual(cloneDemoMessages([]), []);
});

test('演示视图不导入任何接口模块或发起网络/模型请求，并清理定时器与 Esc 中断', () => {
  const source = readFileSync(new URL('../../src/views/demo/index.tsx', import.meta.url), 'utf8');
  assert.equal(/from ['"]@\/services|from ['"]@\/store\/chat|from ['"]axios/.test(source), false);
  assert.equal(/\bfetch\s*\(|XMLHttpRequest|navigator\.sendBeacon|\/api\//.test(source), false);
  assert.match(source, /window\.clearInterval\(timerRef\.current\)/);
  assert.match(source, /event\.key !== 'Escape'/);
  assert.match(source, /stopSimulation/);
  assert.match(source, /本地演示模式 · 示例数据，零注册零额度消耗/);
  assert.match(source, /返回登录/);
});
