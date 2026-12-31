import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readPortal = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

test('Cmd+K 面板、输入与选中态复用既有主题变量，浅色与深色均可读', () => {
  const cmdk = readPortal('components/CmdK/index.scss');
  const base = readPortal('styles/base.scss');

  assert.match(cmdk, /\.cmdk-panel\s*\{[^}]*background: var\(--surface-elevated, #ffffff\);/s);
  assert.doesNotMatch(cmdk, /var\(--surface, /);
  assert.doesNotMatch(cmdk, /var\(--brand(?:-soft)?, /);
  assert.match(cmdk, /\.cmdk-input\s*\{[^}]*color: var\(--app-text, #23211e\);/s);
  assert.match(
    cmdk,
    /\.cmdk-item--active\s*\{[^}]*outline: 1px solid var\(--accent-color, #2e64c7\);[^}]*background: var\(--accent-soft, #e8eefa\);/s
  );
  assert.match(cmdk, /color-mix\(in srgb, var\(--accent-color, #2e64c7\) 22%, transparent\)/);

  const [lightBlock, darkBlock] = base.split(":root[data-theme='dark']");
  assert.ok(lightBlock && darkBlock);
  for (const block of [lightBlock, darkBlock]) {
    for (const variable of [
      '--surface-elevated',
      '--app-text',
      '--text-secondary',
      '--accent-color',
      '--accent-soft'
    ]) {
      assert.match(block, new RegExp(`${variable}:`));
    }
  }
  assert.match(lightBlock, /--surface-elevated: #ffffff/);
  assert.match(darkBlock, /--surface-elevated: #171a21/);
  assert.match(darkBlock, /--app-text: #f5f7fa/);
  assert.match(darkBlock, /--accent-color: var\(--vento-brand\)/);
  assert.match(darkBlock, /--accent-soft: var\(--vento-brand-soft\)/);
});
