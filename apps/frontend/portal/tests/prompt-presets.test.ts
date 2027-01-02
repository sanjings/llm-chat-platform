import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  describePromptContentCounter,
  promptCharLength,
  validatePromptPresetContent,
  validatePromptPresetName
} from '../src/utils/promptPresets.ts';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

const presets = [
  { id: 'p1', name: '代码审查' },
  { id: 'p2', name: 'NestJS 安全审查' }
];

test('个人预设名称校验覆盖空值、20 字边界与重名（编辑自身不误报）', () => {
  assert.equal(validatePromptPresetName('   ', presets), '请输入预设名称');
  assert.equal(validatePromptPresetName('一'.repeat(20), presets), '');
  assert.equal(validatePromptPresetName('一'.repeat(21), presets), '预设名称不能超过 20 字');
  assert.equal(validatePromptPresetName('  代码审查  ', presets), '已有同名预设，请更换名称');
  assert.equal(validatePromptPresetName('代码审查', presets, 'p1'), '');
  assert.equal(validatePromptPresetName('新名称', presets, 'p1'), '');
  assert.equal(promptCharLength('一'.repeat(20)), 20);
});

test('个人预设正文校验覆盖空值、1800 预警与 2000 上限', () => {
  assert.equal(validatePromptPresetContent('   '), '提示词正文不能为空');
  assert.equal(validatePromptPresetContent('正文'), '');
  assert.equal(validatePromptPresetContent('字'.repeat(2000)), '');
  assert.equal(validatePromptPresetContent('字'.repeat(2001)), '超出 2,000 字上限，请精简后保存');
  assert.equal(validatePromptPresetContent(`  ${'字'.repeat(2000)}  `), '');

  assert.deepEqual(describePromptContentCounter('字'.repeat(1799)), {
    length: 1799,
    over: false,
    near: false,
    className: ''
  });
  assert.deepEqual(describePromptContentCounter('字'.repeat(1800)), {
    length: 1800,
    over: false,
    near: true,
    className: 'warn'
  });
  assert.deepEqual(describePromptContentCounter('字'.repeat(2001)), {
    length: 2001,
    over: true,
    near: false,
    className: 'err'
  });
});

test('个人预设接口对齐后端四条路由，并校验业务响应码', () => {
  const apiSource = readSource('services/api/promptPreset.ts');
  assert.match(apiSource, /\/api\/prompt-preset\/list/);
  assert.match(apiSource, /\/api\/prompt-preset\/create/);
  assert.match(apiSource, /\/api\/prompt-preset\/update/);
  assert.match(apiSource, /\/api\/prompt-preset\/delete\/\$\{encodeURIComponent\(id\)\}/);
  assert.match(apiSource, /res\.code !== ApiResponseCode\.SUCCESS/);
  assert.doesNotMatch(apiSource, /localStorage|sessionStorage/);
});

test('系统提示词弹窗分区内置预设与我的预设，0 条不渲染空区块仅保留编辑区入口', () => {
  const promptSource = readSource('views/chat/components/Window/Prompt/index.tsx');
  const librarySource = readSource('components/PromptPresetLibrary/index.tsx');

  assert.match(promptSource, /preset-group-title">内置预设/);
  assert.match(promptSource, /preset-group-title">我的预设/);
  // 内置预设为只读 5 项，仅选中写入草稿，不渲染编辑/删除操作
  assert.equal((promptSource.match(/key: '(none|translate|review|concise|polish)'/g) || []).length, 5);
  assert.match(promptSource, /SYSTEM_PROMPT_PRESETS\.map\(/);
  assert.match(promptSource, /preset-card--builtin/);
  assert.match(promptSource, /setSpDraft\(value\)/);
  assert.match(promptSource, /\{myPresets\.length\} \/ \{PROMPT_PRESET_LIMIT\}/);
  assert.match(promptSource, /: myPresets\.length > 0 \? \(/);
  assert.match(promptSource, /<span>存为我的预设<\/span>/);
  assert.match(promptSource, /disabled=\{isPresetFull \|\| spPresetSaving\}/);
  assert.match(promptSource, /PROMPT_PRESET_LIMIT_ERROR/);
  // 清除按钮沿用 v0.2.0 规则：仅当前会话已有 systemPrompt 快照时展示
  assert.match(promptSource, /\{savedPrompt \? \(\s*<Button type="text" danger/);
  // 应用预设只写入会话系统提示词快照，不修改个人预设正文
  assert.match(promptSource, /requestSessionUpdateSystemPrompt\(sessionId, value\)/);
  assert.match(promptSource, /requestSessionUpdateSystemPrompt\(sessionId, null\)/);
  assert.match(promptSource, /setSpDraft\(preset\.content\)/);
  // 校验失败就近红字并阻止提交，不弹 toast
  assert.match(promptSource, /if \(nameError \|\| contentError\) return;/);
  assert.match(promptSource, /validatePromptPresetName\(/);
  assert.match(promptSource, /validatePromptPresetContent\(/);
  assert.match(librarySource, /PROMPT_PRESET_CONTENT_EMPTY_ERROR/);
});

test('个人预设卡片支持行内编辑、就近删除确认与 20 条上限，操作图标桌面悬停/聚焦显示且窄屏常显', () => {
  const librarySource = readSource('components/PromptPresetLibrary/index.tsx');
  const libraryStyle = readSource('components/PromptPresetLibrary/index.scss');

  assert.match(librarySource, /删除「<strong>\{confirmPreset\.name\}<\/strong>」？已创建的会话不受影响。/);
  assert.match(librarySource, /取消/);
  assert.match(librarySource, /确认删除/);
  assert.match(librarySource, /role="alert"/);
  assert.match(librarySource, /aria-label={`编辑 \$\{preset\.name\}`}/);
  assert.match(librarySource, /aria-label={`删除 \$\{preset\.name\}`}/);
  assert.match(librarySource, /更新预设/);
  assert.match(librarySource, /保存预设/);
  assert.match(librarySource, /requestPromptPresetCreate/);
  assert.match(librarySource, /requestPromptPresetUpdate/);
  assert.match(librarySource, /requestPromptPresetDelete/);
  assert.match(librarySource, /requestPromptPresetList/);
  assert.match(librarySource, /onNameChange/);
  assert.match(libraryStyle, /\.preset-grid\s*\{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/s);
  assert.match(
    libraryStyle,
    /@media screen and \(max-width: 768px\)[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/
  );
  assert.match(libraryStyle, /@media screen and \(max-width: 390px\)[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/);
  // 桌面操作图标 hover/focus-within 显示，768 及以下常显，390 行卡操作位常显
  assert.match(libraryStyle, /\.preset-card-ops\s*\{[^}]*opacity: 0/s);
  assert.match(
    libraryStyle,
    /\.preset-card:hover \.preset-card-ops,\s*\.preset-card:focus-within \.preset-card-ops\s*\{[^}]*opacity: 1/s
  );
  assert.match(libraryStyle, /@media screen and \(max-width: 768px\)[\s\S]*?\.preset-card-ops\s*\{[^}]*opacity: 1/);
  assert.match(
    libraryStyle,
    /@media screen and \(max-width: 390px\)[\s\S]*?\.preset-card-ops\s*\{[^}]*position: static;[^}]*opacity: 1/s
  );
  assert.match(libraryStyle, /\.preset-confirm\s*\{[^}]*grid-column: 1 \/ -1/s);
  assert.match(libraryStyle, /\.preset-card--builtin \.preset-card-name\s*\{[^}]*padding-right: 0/s);
  assert.match(libraryStyle, /\.preset-card-name\s*\{[^}]*padding-right: 0/s);
  assert.match(
    libraryStyle,
    /@media screen and \(min-width: 769px\)\s*\{[\s\S]*?\.preset-card:not\(\.preset-card--builtin\):hover \.preset-card-name,\s*\.preset-card:not\(\.preset-card--builtin\):focus-within \.preset-card-name\s*\{[^}]*padding-right: 52px/s
  );
  // 行内保存条与编辑条打开时聚焦名称输入
  assert.match(librarySource, /inputRef\.current\?\.focus\(\)/);
});

test('输入栏系统提示词标签匹配个人预设名，已有非内置提示词时自动加载一次个人预设', () => {
  const promptSource = readSource('views/chat/components/Window/Prompt/index.tsx');

  assert.match(promptSource, /SYSTEM_PROMPT_PRESETS\.find\(\(item\) => item\.text === savedPrompt\)\?\.name/);
  assert.match(
    promptSource,
    /savedPrompt \? myPresets\.find\(\(item\) => item\.content\.trim\(\) === savedPrompt\)\?\.name : undefined/
  );
  assert.match(promptSource, /const spTagLabel = savedPrompt \? presetName : '系统提示词';/);
  assert.match(
    promptSource,
    /useEffect\(\(\) => \{\s*if \(!savedPrompt \|\| builtinPresetName \|\| autoPresetsLoadedRef\.current\) return;\s*autoPresetsLoadedRef\.current = true;\s*void loadMyPresets\(\);/
  );
  assert.match(promptSource, /requestPromptPresetList\(\)/);
});

test('设置中心「通用」复用个人预设管理组件，提供新建编辑与删除确认', () => {
  const settingsSource = readSource('views/settings/index.tsx');
  const librarySource = readSource('components/PromptPresetLibrary/index.tsx');

  assert.match(settingsSource, /import \{ PromptPresetManager \} from '@\/components\/PromptPresetLibrary'/);
  assert.match(settingsSource, /aria-label="个人预设"/);
  assert.match(settingsSource, /<PromptPresetManager \/>/);
  assert.match(librarySource, /export function PromptPresetManager/);
  assert.match(librarySource, /新建预设/);
  assert.match(librarySource, /selectable=\{false\}/);
});
