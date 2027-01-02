import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

test('输入栏模型选择器支持新会话与历史会话切换，不写回个人默认', () => {
  const windowSource = readSource('views/chat/components/Window/index.tsx');
  const promptSource = readSource('views/chat/components/Window/Prompt/index.tsx');
  const modelSource = readSource('views/chat/components/Window/Model/index.tsx');
  const sessionApiSource = readSource('services/api/session.ts');

  assert.match(promptSource, /actions-left/);
  assert.match(promptSource, /modelPicker/);
  assert.match(windowSource, /modelPicker=\{/);
  assert.match(windowSource, /requestChatModels/);
  assert.match(windowSource, /requestUserDefaultModel/);
  assert.match(windowSource, /resolveEffectiveModelId/);
  assert.match(windowSource, /requestSessionUpdateModel/);
  assert.match(windowSource, /handleSelectModel/);
  assert.match(windowSource, /setSelectedBySession/);
  assert.match(sessionApiSource, /\/api\/session\/\$\{encodeURIComponent\(id\)\}\/model/);
  assert.doesNotMatch(windowSource, /isEmptyView && !showHistorySkeleton && <Model/);
  assert.doesNotMatch(windowSource, /Segmented/);
  assert.doesNotMatch(promptSource, /Segmented/);
  assert.doesNotMatch(modelSource, /Segmented/);

  assert.match(modelSource, /Dropdown/);
  assert.match(modelSource, /activeModelId/);
  assert.match(modelSource, /onSelect/);
  assert.match(modelSource, /unavailableReason/);
  assert.doesNotMatch(modelSource, /updateUserDefaultModel/);
});

test('历史会话流式生成中禁用模型切换，切换仅作用于后续消息', () => {
  const windowSource = readSource('views/chat/components/Window/index.tsx');
  const modelSource = readSource('views/chat/components/Window/Model/index.tsx');

  assert.match(modelSource, /const locked = streaming \|\| switching/);
  assert.match(modelSource, /disabled=\{locked\}/);
  assert.match(modelSource, /aria-disabled=\{locked\}/);
  assert.match(modelSource, /正在生成回复，请等待完成或停止后再切换/);
  assert.match(modelSource, /if \(locked\)/);
  assert.match(windowSource, /if \(streaming \|\| switchingModel\) return/);
  assert.match(windowSource, /onSelect=\{\(modelId\) => void handleSelectModel\(modelId\)\}/);
  assert.match(windowSource, /onSessionUpdated\(\)/);
});

test('原绑定模型不可用或全部不可用时展示警告态与去设置入口，并禁用发送', () => {
  const windowSource = readSource('views/chat/components/Window/index.tsx');
  const modelSource = readSource('views/chat/components/Window/Model/index.tsx');
  const promptSource = readSource('views/chat/components/Window/Prompt/index.tsx');

  assert.match(modelSource, /model-trigger--warn/);
  assert.match(modelSource, /resolveModelAvailability/);
  assert.match(modelSource, /当前所有模型均不可用，请先配置可用 API Key。/);
  assert.match(modelSource, /去设置配置 API Key/);
  assert.match(modelSource, /原绑定模型/);
  assert.match(modelSource, /去设置配置/);
  assert.match(
    windowSource,
    /const sendDisabled = !modelsLoaded \|\| !availability\.anyAvailable \|\| availability\.unavailable/
  );
  assert.match(windowSource, /SETTINGS_PATH/);
  assert.match(windowSource, /createSettingsEntryState\(location\.pathname, 'models'\)/);
  assert.match(promptSource, /disabled=\{sendDisabled \|\| \(!text\.trim\(\) && files\.length === 0\)\}/);
});
