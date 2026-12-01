import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

test('模型选择在输入框左下角，新会话可切换且不写回默认，已有会话只读展示绑定模型', () => {
  const windowSource = readSource('views/chat/components/Window/index.tsx');
  const promptSource = readSource('views/chat/components/Window/Prompt/index.tsx');
  const modelSource = readSource('views/chat/components/Window/Model/index.tsx');

  assert.match(promptSource, /actions-left/);
  assert.match(promptSource, /modelPicker/);
  assert.match(windowSource, /modelPicker=\{/);
  assert.match(windowSource, /boundModelId=\{curSession\?\.llmModelId\}/);
  assert.doesNotMatch(windowSource, /isEmptyView && !showHistorySkeleton && <Model/);
  assert.doesNotMatch(windowSource, /Segmented/);
  assert.doesNotMatch(promptSource, /Segmented/);
  assert.doesNotMatch(modelSource, /Segmented/);

  assert.match(modelSource, /Dropdown/);
  assert.match(modelSource, /requestUserDefaultModel/);
  assert.match(modelSource, /requestChatModels/);
  assert.match(modelSource, /resolveEffectiveModelId/);
  assert.match(modelSource, /pickedByUser/);
  assert.match(modelSource, /readOnly/);
  assert.match(modelSource, /当前会话已绑定模型/);
  assert.match(modelSource, /unavailableReason/);
  assert.match(modelSource, /disabled: !item\.available/);
  assert.doesNotMatch(modelSource, /updateUserDefaultModel/);
});

test('设置里的个人默认模型及其接口保持不变', () => {
  const source = readSource('views/settings/index.tsx');
  assert.match(source, /默认模型/);
  assert.match(source, /requestUserDefaultModel/);
  assert.match(source, /updateUserDefaultModel/);
  assert.match(source, /在某个新会话里临时改选不会改写这里的默认/);
});
