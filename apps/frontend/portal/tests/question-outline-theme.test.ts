import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readPortal = (relativePath: string) =>
  readFileSync(new URL(`../../src/${relativePath}`, import.meta.url), 'utf8');

test('桌面提问大纲复用既有主题表面变量，浅色与深色都有定义', () => {
  const outline = readPortal('components/QuestionOutline/index.scss');
  const base = readPortal('styles/base.scss');

  assert.match(outline, /background: var\(--surface-elevated, #ffffff\);/);
  assert.doesNotMatch(outline, /var\(--surface, /);
  assert.match(outline, /color: var\(--app-text, #23211e\);/);

  const [lightBlock, darkBlock] = base.split(":root[data-theme='dark']");
  assert.ok(lightBlock && darkBlock);
  assert.match(lightBlock, /--surface-elevated: #ffffff/);
  assert.match(lightBlock, /--app-text: #111318/);
  assert.match(darkBlock, /--surface-elevated: #171a21/);
  assert.match(darkBlock, /--app-text: #f5f7fa/);
});
