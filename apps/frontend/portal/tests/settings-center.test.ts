import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  getModelProviderLabel,
  groupModelsByProvider,
  isModelEffective,
  resolveAvailableEffectiveModelId
} from '../src/utils/defaultModel.ts';
import { SETTINGS_SECTIONS } from '../src/views/settings/settingsNavigation.ts';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

test('设置中心分组导航包含 通用、模型与密钥、账号与安全 三个分组', () => {
  assert.deepEqual(
    SETTINGS_SECTIONS.map((item) => [item.key, item.label]),
    [
      ['general', '通用'],
      ['models', '模型与密钥'],
      ['account', '账号与安全']
    ]
  );
});

test('模型按提供商分组并统计可用数量，保留原始顺序', () => {
  const groups = groupModelsByProvider([
    { id: 'qwen3.7-plus', provider: 'dashscope', available: true },
    { id: 'deepseek-flash', provider: 'openai_compatible', available: false },
    { id: 'qwen3.8-flash', provider: 'dashscope', available: true }
  ]);

  assert.equal(groups.length, 2);
  assert.equal(groups[0].provider, 'dashscope');
  assert.equal(groups[0].label, '通义千问');
  assert.equal(groups[0].availableCount, 2);
  assert.deepEqual(
    groups[0].models.map((item) => item.id),
    ['qwen3.7-plus', 'qwen3.8-flash']
  );

  assert.equal(groups[1].provider, 'openai_compatible');
  assert.equal(groups[1].label, 'DeepSeek');
  assert.equal(groups[1].availableCount, 0);
  assert.equal(getModelProviderLabel('custom'), 'custom');
  assert.equal(getModelProviderLabel(undefined), '其他模型');
});

test('不可用模型绝不会被判定为当前已生效模型', () => {
  const mixed = [
    { id: 'qwen3.7-plus', provider: 'dashscope', available: true },
    { id: 'deepseek-flash', provider: 'openai_compatible', available: false }
  ];
  // 即使首选或已保存默认指向不可用模型，也只把实际可用的模型标为生效
  const effectiveMixed = resolveAvailableEffectiveModelId('deepseek-flash', mixed, 'qwen3.7-plus', 'deepseek-flash');
  assert.equal(effectiveMixed, 'qwen3.7-plus');
  assert.equal(isModelEffective(mixed[0], effectiveMixed), true);
  assert.equal(isModelEffective(mixed[1], effectiveMixed), false);

  // 全部模型均不可用时，生效 ID 为空，任何不可用模型都不能误标为已生效
  const noneAvailable = [
    { id: 'qwen3.7-plus', provider: 'dashscope', available: false },
    { id: 'deepseek-flash', provider: 'openai_compatible', available: false }
  ];
  const effectiveNone = resolveAvailableEffectiveModelId('qwen3.7-plus', noneAvailable, 'qwen3.7-plus', 'qwen3.7-plus');
  assert.equal(effectiveNone, '');
  assert.equal(isModelEffective(noneAvailable[0], 'qwen3.7-plus'), false);
  assert.equal(isModelEffective(noneAvailable[1], effectiveNone), false);
});

test('设置页重构为双栏分组导航、提供商分组单选模型、折叠 API Key 与折叠改密', () => {
  const tsx = readSource('views/settings/index.tsx');
  const scss = readSource('views/settings/index.scss');
  const themeSwitch = readSource('components/ThemeSwitch/index.tsx');

  // 保留独立页与返回对话，默认模型不再使用横向 Segmented
  assert.match(tsx, /返回对话/);
  assert.doesNotMatch(tsx, /Segmented/);
  assert.match(tsx, /groupModelsByProvider/);
  assert.match(tsx, /isModelEffective/);
  assert.match(tsx, /已生效/);
  assert.match(tsx, /去配置 Key/);

  // API Key 默认折叠状态行 + 掩码占位（不回显明文）
  assert.match(tsx, /expandedProvider/);
  assert.match(tsx, /CONFIGURED_KEY_MASK/);
  assert.doesNotMatch(tsx, /sk-/);

  // 登录密码默认折叠
  assert.match(tsx, /passwordExpanded/);

  // 响应式 <=768px 顶部横向分段 Tab 且内容区无横向溢出
  assert.match(scss, /@media \(max-width: 768px\)/);
  assert.match(scss, /flex-direction: row/);
  assert.match(scss, /overflow-x: hidden/);

  // 设置页主题选择为可视化卡片
  assert.match(themeSwitch, /theme-switch-cards/);
  assert.match(themeSwitch, /当前/);
});
