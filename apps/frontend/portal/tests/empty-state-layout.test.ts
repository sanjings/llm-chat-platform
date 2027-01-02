import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

const EMOJI_PATTERN = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

test('空态首屏分层：Hero 与输入框分槽、PC 中上区与响应式大间距、H5 拇指区下沉', () => {
  const windowSource = readSource('views/chat/components/Window/index.tsx');
  const windowScss = readSource('views/chat/components/Window/index.scss');

  assert.match(windowSource, /chat-window-inner\$\{centeredLayout \? ' chat-window-inner--empty' : ''\}/);
  assert.match(windowSource, /className="chat-window-empty-hero"/);
  assert.match(windowSource, /className="chat-window-empty-logo"/);
  assert.match(windowSource, /className="chat-window-empty-title"/);
  assert.match(windowSource, /className="chat-window-composer-slot"/);
  assert.doesNotMatch(windowSource, /justifyContent: centeredLayout \? 'center' : 'flex-start'/);
  assert.doesNotMatch(windowSource, EMOJI_PATTERN);

  // 输入框始终位于同一 slot（发送首条消息时不改变容器位置）
  assert.match(windowSource, /<div className="chat-window-composer-slot">[\s\S]*?<Prompt/);
  assert.match(
    windowSource,
    /<div className="chat-window-composer-slot">[\s\S]*?\{!isEmptyView && <p className="ai-tip">/
  );

  // PC：上下留白 0.72 / 1.28，标题与输入框之间 clamp(48px, 8vh, 76px)
  assert.match(windowScss, /&--empty[\s\S]*?flex: 0\.72 1 24px/);
  assert.match(windowScss, /&--empty[\s\S]*?flex: 1\.28 1 24px/);
  assert.match(windowScss, /&-empty-hero[\s\S]*?margin-bottom: clamp\(48px, 8vh, 76px\)/);
  assert.match(windowScss, /&-composer-slot[\s\S]*?flex-shrink: 0/);

  // H5：标题区居中偏上、输入框下沉并保留安全区呼吸边距
  assert.match(windowScss, /@media \(max-width: 768px\)[\s\S]*?&-inner--empty/);
  assert.match(
    windowScss,
    /&-inner--empty[\s\S]*?justify-content: space-between[\s\S]*?max\(16px, env\(safe-area-inset-bottom\)\)/
  );
  assert.match(
    windowScss,
    /chat-window-empty-hero[\s\S]*?flex: 1[\s\S]*?justify-content: center[\s\S]*?padding-bottom: 10%/
  );
  assert.match(windowScss, /chat-window-empty-logo[\s\S]*?width: 52px/);
  assert.match(windowScss, /chat-window-empty-title[\s\S]*?font-size: 18px/);
});

test('390px 空态输入栏含深度思考开关保持单行不挤出', () => {
  const promptScss = readSource('views/chat/components/Window/Prompt/index.scss');
  const modelScss = readSource('views/chat/components/Window/Model/index.scss');

  assert.match(promptScss, /\.actions \{[\s\S]*?flex-wrap: nowrap/);
  assert.match(promptScss, /\.actions-left \{[\s\S]*?flex-wrap: nowrap[\s\S]*?overflow: hidden/);
  assert.match(promptScss, /@media screen and \(max-width: 390px\)[\s\S]*?\.think-full \{\s*display: none;/);
  assert.match(promptScss, /@media screen and \(max-width: 390px\)[\s\S]*?\.think-short \{\s*display: inline;/);
  assert.match(modelScss, /@media \(max-width: 390px\)[\s\S]*?max-width: 104px/);
});
