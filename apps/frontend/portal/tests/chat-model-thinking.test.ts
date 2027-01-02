import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  getAlternativeModels,
  getModelOption,
  resolveEnableThinking,
  resolveModelAvailability,
  resolveThinkingControl,
  thinkingModeLabel
} from '../src/utils/chatModels.ts';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

const baseModel = {
  id: 'qwen3.7-plus',
  provider: 'dashscope' as const,
  available: true,
  unavailableReason: null
};

test('深度思考开关严格消费服务端 thinkingMode 与 defaultThinking', () => {
  const optional = { ...baseModel, thinkingMode: 'optional' as const, defaultThinking: true };
  const optionalDefaultOff = { ...baseModel, thinkingMode: 'optional' as const, defaultThinking: false };
  const always = { ...baseModel, thinkingMode: 'always' as const, defaultThinking: true };
  const unsupported = { ...baseModel, thinkingMode: 'unsupported' as const, defaultThinking: false };

  const on = resolveThinkingControl({ option: optional });
  assert.equal(on.mode, 'optional');
  assert.equal(on.pressed, true);
  assert.equal(on.disabled, false);
  assert.equal(on.tooltip, '点击关闭深度思考');

  const rememberedOff = resolveThinkingControl({ option: optional, remembered: false });
  assert.equal(rememberedOff.pressed, false);
  assert.equal(rememberedOff.tooltip, '点击开启深度思考');

  const defaultOff = resolveThinkingControl({ option: optionalDefaultOff, remembered: true });
  assert.equal(defaultOff.pressed, true);

  const locked = resolveThinkingControl({ option: always });
  assert.equal(locked.mode, 'always');
  assert.equal(locked.locked, true);
  assert.equal(locked.disabled, true);
  assert.equal(locked.pressed, true);
  assert.equal(locked.tooltip, '该模型固定开启深度思考');

  const none = resolveThinkingControl({ option: unsupported });
  assert.equal(none.mode, 'unsupported');
  assert.equal(none.pressed, false);
  assert.equal(none.disabled, true);
  assert.equal(none.tooltip, '当前模型不支持深度思考');

  assert.equal(resolveEnableThinking(optional, false), false);
  assert.equal(resolveEnableThinking(optional, true), true);
  assert.equal(resolveEnableThinking(optionalDefaultOff), false);
  assert.equal(resolveEnableThinking(always, false), true);
  assert.equal(resolveEnableThinking(unsupported, true), undefined);
});

test('生成中、模型不可用或能力未知时禁用思考开关并给出对应提示', () => {
  const optional = { ...baseModel, thinkingMode: 'optional' as const, defaultThinking: true };

  const streaming = resolveThinkingControl({ option: optional, streaming: true });
  assert.equal(streaming.disabled, true);
  assert.equal(streaming.tooltip, '正在生成回复，请等待完成或停止后再切换');

  const unavailable = resolveThinkingControl({ option: optional, unavailable: true });
  assert.equal(unavailable.disabled, true);
  assert.equal(unavailable.tooltip, '当前模型不可用');

  const missing = resolveThinkingControl({ option: baseModel });
  assert.equal(missing.mode, 'unknown');
  assert.equal(missing.disabled, true);
  assert.equal(missing.pressed, false);
  assert.equal(missing.tooltip, '暂无法确认该模型的思考能力');
  assert.equal(resolveEnableThinking(baseModel), undefined);
});

test('模型匹配大小写无关，下线模型与全部不可用场景可区分', () => {
  const models = [
    { ...baseModel, id: 'Qwen3.7-Plus', thinkingMode: 'optional' as const, defaultThinking: true },
    { ...baseModel, id: 'deepseek-v4', available: false, unavailableReason: '未配置 DeepSeek API Key' },
    { ...baseModel, id: 'qwen3.8-flash', thinkingMode: 'always' as const, defaultThinking: true }
  ];

  assert.equal(getModelOption(models, ' qwen3.7-plus ')?.id, 'Qwen3.7-Plus');
  const offline = resolveModelAvailability(models, 'gone-model');
  assert.equal(offline.unavailable, true);
  assert.equal(offline.anyAvailable, true);
  assert.match(offline.reason, /已下线/);

  const blocked = resolveModelAvailability(models, 'deepseek-v4');
  assert.equal(blocked.unavailable, true);
  assert.equal(blocked.reason, '未配置 DeepSeek API Key');

  const none = resolveModelAvailability(
    [{ ...baseModel, available: false, unavailableReason: '无 Key' }],
    'qwen3.7-plus'
  );
  assert.equal(none.anyAvailable, false);
  assert.equal(none.unavailable, true);

  assert.deepEqual(
    getAlternativeModels(models, 'qwen3.7-plus').map((item) => item.id),
    ['qwen3.8-flash']
  );
  assert.equal(thinkingModeLabel('optional'), '可切换思考');
  assert.equal(thinkingModeLabel('always'), '固定思考');
  assert.equal(thinkingModeLabel('unsupported'), '无思考链');
});

test('存量会话 llmModelId 为空时回退个人默认或可用默认，不改写历史消息', () => {
  const windowSource = readSource('views/chat/components/Window/index.tsx');
  const itemSource = readSource('views/chat/components/Window/Message/Item.tsx');

  assert.match(windowSource, /const sessionBoundModelId = curSession\?\.llmModelId\?\.trim\(\) \|\| '';/);
  assert.match(
    windowSource,
    /const activeModelId =\s*selectedBySession\[sessionKey\] \|\| sessionBoundModelId \|\| resolvedDefaultModel \|\| DEFAULT_MODEL_ID;/
  );
  assert.match(windowSource, /resolveThinkingControl\(\{/);
  assert.match(windowSource, /enableThinkingForRequest/);
  assert.match(windowSource, /enableThinking: enableThinkingForRequest/);
  assert.match(itemSource, /msg\.modelId\?\.trim\(\) \|\| fallbackModelId\?\.trim\(\) \|\| null/);
});

test('输入栏窄屏单行布局与思考胶囊可访问性', () => {
  const promptSource = readSource('views/chat/components/Window/Prompt/index.tsx');
  const promptStyle = readSource('views/chat/components/Window/Prompt/index.scss');
  const modelSource = readSource('views/chat/components/Window/Model/index.tsx');
  const modelStyle = readSource('views/chat/components/Window/Model/index.scss');
  const itemSource = readSource('views/chat/components/Window/Message/Item.tsx');

  assert.match(promptSource, /Tooltip title=\{thinkingControl\.tooltip\}/);
  assert.match(promptSource, /aria-pressed=\{thinkingControl\.pressed\}/);
  assert.match(promptSource, /aria-disabled=\{thinkingControl\.disabled \|\| thinkingControl\.locked\}/);
  assert.match(promptSource, /className="think-full"/);
  assert.match(promptSource, /className="think-short"/);
  assert.match(promptStyle, /flex-wrap: nowrap/);
  assert.match(promptStyle, /@media screen and \(max-width: 390px\)/);
  assert.match(promptStyle, /\.think-full\s*\{\s*display: none;/);
  assert.match(promptStyle, /\.think-short\s*\{\s*display: inline;/);
  assert.match(promptStyle, /&\.unsupported,\s*&\[aria-disabled='true'\]:not\(\.locked\)/);
  assert.match(promptStyle, /&\.locked\s*\{[^}]*color: var\(--vento-brand\)/s);
  assert.match(promptSource, /<Tooltip title=\{thinkingControl\.tooltip\} trigger=\{\['hover', 'focus'\]\}>/);
  assert.match(modelSource, /<Tooltip title=\{triggerTip\} trigger=\{\['hover', 'focus'\]\}>/);
  assert.match(modelStyle, /@media \(max-width: 390px\)/);
  assert.match(modelStyle, /max-width: 104px;/);
  assert.match(itemSource, /msg\.reasoning\?\.trim\(\) \? <ReasoningBlock/);
});

test('流式失败消息支持切换模型重试、去设置配置 Key 与模型短标识', () => {
  const windowSource = readSource('views/chat/components/Window/index.tsx');
  const itemSource = readSource('views/chat/components/Window/Message/Item.tsx');
  const storeSource = readSource('store/chat.ts');
  const itemStyle = readSource('views/chat/components/Window/Message/item.scss');

  assert.match(itemSource, /getAlternativeModels\(modelList, failedModelId\)/);
  assert.match(itemSource, /const retryDisabled = busy \|\| !anyAvailable;/);
  assert.match(itemSource, /切换模型重试/);
  assert.match(itemSource, /选择其他可用模型重试/);
  assert.match(itemSource, /去设置配置 Key/);
  assert.match(itemSource, /const retryWithModel = async \(targetModelId: string\)/);
  assert.match(itemSource, /targetModelId/);
  assert.match(itemSource, /onModelSwitched/);
  assert.match(itemSource, /className="msg-model-tag"/);
  assert.match(itemStyle, /\.msg-model-tag\s*\{/);
  assert.match(itemStyle, /font-family: ui-monospace/);
  assert.match(itemStyle, /margin-left: auto;/);
  assert.match(windowSource, /models=\{models\}/);
  assert.match(windowSource, /onModelSwitched=\{handleModelSwitched\}/);
  assert.match(windowSource, /onGoSettings=\{handleGoSettings\}/);
  assert.match(storeSource, /onModelSwitched\?: \(modelId: string\) => void/);
  assert.match(storeSource, /options\?\.onModelSwitched\?\.\(modelId\)/);
  assert.match(storeSource, /enableThinking: options\.enableThinking/);
});
