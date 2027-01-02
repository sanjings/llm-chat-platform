import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  AppTheme,
  DEFAULT_THEME_PREFERENCE,
  normalizeThemePreference,
  resolveSystemTheme,
  resolveThemePreference,
  SYSTEM_THEME_QUERY,
  THEME_PREFERENCE_OPTIONS,
  ThemePreference
} from '../src/utils/theme.ts';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

test('未存储时默认跟随系统，旧版 light/dark 偏好保持原样', () => {
  assert.equal(DEFAULT_THEME_PREFERENCE, ThemePreference.SYSTEM);
  assert.equal(resolveThemePreference(AppTheme.LIGHT, AppTheme.DARK), AppTheme.LIGHT);
  assert.equal(resolveThemePreference(AppTheme.DARK, AppTheme.LIGHT), AppTheme.DARK);
});

test('跟随系统时按 prefers-color-scheme 解析出实际外观', () => {
  assert.equal(SYSTEM_THEME_QUERY, '(prefers-color-scheme: dark)');
  assert.equal(resolveSystemTheme(true), AppTheme.DARK);
  assert.equal(resolveSystemTheme(false), AppTheme.LIGHT);
  assert.equal(resolveThemePreference(ThemePreference.SYSTEM, AppTheme.DARK), AppTheme.DARK);
  assert.equal(resolveThemePreference(ThemePreference.SYSTEM, AppTheme.LIGHT), AppTheme.LIGHT);
});

test('非法或缺失的偏好回落到跟随系统', () => {
  for (const value of [undefined, null, '', 'auto', 'Dark', 1, {}]) {
    assert.equal(normalizeThemePreference(value), ThemePreference.SYSTEM);
    assert.equal(resolveThemePreference(value, AppTheme.DARK), AppTheme.DARK);
    assert.equal(resolveThemePreference(value, AppTheme.LIGHT), AppTheme.LIGHT);
  }
});

test('设置页、侧栏和登录页开关共用同一持久化偏好与解析结果', () => {
  const storeSource = readSource('store/app.ts');
  const appSource = readSource('App.tsx');
  const settingsSource = readSource('views/settings/index.tsx');
  const themeSwitchSource = readSource('components/ThemeSwitch/index.tsx');

  assert.match(storeSource, /name: 'STORE_APP'/);
  assert.match(storeSource, /partialize: \(state\) => \(\{ themeMode: state\.themeMode \}\)/);
  assert.match(storeSource, /themeMode: DEFAULT_THEME_PREFERENCE/);
  assert.match(storeSource, /selectResolvedTheme/);

  assert.match(appSource, /useAppStore\(selectResolvedTheme\)/);
  assert.match(appSource, /themeMode !== ThemePreference\.SYSTEM/);
  assert.match(appSource, /window\.matchMedia\(SYSTEM_THEME_QUERY\)/);
  assert.match(appSource, /removeEventListener\('change', syncSystemTheme\)/);

  assert.match(settingsSource, /<ThemeSwitch block \/>/);
  assert.match(settingsSource, /跟随系统会随设备外观自动切换/);
  assert.doesNotMatch(settingsSource, /暂无可配置项|Empty/);

  assert.match(themeSwitchSource, /state\.themeMode/);
  assert.match(themeSwitchSource, /state\.setThemeMode/);
  assert.match(themeSwitchSource, /THEME_PREFERENCE_OPTIONS/);
  assert.match(themeSwitchSource, /ThemePreference/);
  assert.doesNotMatch(themeSwitchSource, /selectResolvedTheme|resolvedTheme === AppTheme\.DARK/);

  assert.match(readSource('utils/theme.ts'), /跟随系统/);
  assert.equal(
    THEME_PREFERENCE_OPTIONS.map((option) => option.value).join(','),
    [ThemePreference.LIGHT, ThemePreference.DARK, ThemePreference.SYSTEM].join(',')
  );
});

const EMOJI_PATTERN = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

test('紧凑三图标主题胶囊具备 radiogroup/radio 语义、键盘方向键与悬停 Tooltip，零 emoji', () => {
  const themeSwitchSource = readSource('components/ThemeSwitch/index.tsx');
  const themeSwitchScss = readSource('components/ThemeSwitch/index.scss');

  assert.match(themeSwitchSource, /role="radiogroup"/);
  assert.match(themeSwitchSource, /aria-label="外观主题"/);
  assert.match(themeSwitchSource, /role="radio"/);
  assert.match(themeSwitchSource, /aria-checked=\{active\}/);
  assert.match(themeSwitchSource, /aria-label=\{option\.label\}/);
  assert.match(themeSwitchSource, /tabIndex=\{active \? 0 : -1\}/);
  assert.match(themeSwitchSource, /ArrowRight/);
  assert.match(themeSwitchSource, /ArrowLeft/);
  assert.match(themeSwitchSource, /ArrowDown/);
  assert.match(themeSwitchSource, /ArrowUp/);
  assert.match(themeSwitchSource, /Tooltip/);
  assert.match(themeSwitchSource, /viewBox="0 0 24 24"/);
  assert.match(themeSwitchSource, /theme === 'light'/);
  assert.match(themeSwitchSource, /theme === 'dark'/);
  assert.match(themeSwitchSource, /M8 21h8M12 17v4/);
  assert.doesNotMatch(themeSwitchSource, EMOJI_PATTERN);
  assert.doesNotMatch(themeSwitchSource, /Segmented/);

  assert.match(themeSwitchScss, /\.theme-capsule/);
  assert.match(themeSwitchScss, /width: 88px/);
  assert.match(themeSwitchScss, /height: 28px/);
  assert.match(themeSwitchScss, /stroke-width: 1\.65/);
  assert.match(themeSwitchScss, /aria-checked='true'/);

  // 设置中心三张主题预览卡（block 模式）保持不变
  assert.match(themeSwitchSource, /theme-switch-cards/);
  assert.match(themeSwitchSource, /THEME_PREFERENCE_OPTIONS\.map/);
  assert.match(themeSwitchSource, /theme-switch-card__preview/);
});

test('侧栏顶栏与登录页顶栏复用紧凑胶囊，单行两端对齐且零 emoji', () => {
  const chatSource = readSource('views/chat/index.tsx');
  const chatScss = readSource('views/chat/index.scss');
  const loginSource = readSource('views/login/index.tsx');
  const loginScss = readSource('views/login/index.scss');
  const settingsSource = readSource('views/settings/index.tsx');

  assert.match(chatSource, /className="chat-page__panel-header"/);
  assert.match(chatSource, /className="chat-page__brand"/);
  assert.match(chatSource, /<ThemeSwitch \/>/);
  assert.doesNotMatch(chatSource, /<ThemeSwitch block/);
  assert.doesNotMatch(chatSource, EMOJI_PATTERN);

  const panelHeaderBlock = chatScss.match(/&__panel-header \{[^}]*\}/);
  assert.ok(panelHeaderBlock, '应存在 chat-page__panel-header 样式');
  assert.match(panelHeaderBlock[0], /justify-content: space-between/);
  assert.match(panelHeaderBlock[0], /align-items: center/);
  assert.doesNotMatch(panelHeaderBlock[0], /flex-direction: column/);
  assert.match(chatScss, /&__brand-name[\s\S]*?font-size: 17px/);

  assert.match(loginSource, /className="auth-card__header"/);
  assert.match(loginSource, /<ThemeSwitch \/>/);
  assert.doesNotMatch(loginSource, /<ThemeSwitch block/);
  assert.doesNotMatch(loginSource, EMOJI_PATTERN);
  assert.match(loginScss, /&__header[\s\S]*?justify-content: space-between/);

  assert.match(settingsSource, /<ThemeSwitch block \/>/);
});
