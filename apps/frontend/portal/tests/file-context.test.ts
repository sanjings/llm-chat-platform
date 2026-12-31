import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFileBlocks, parseFileBlocks } from '../src/utils/fileContext.ts';

test('buildFileBlocks 与 parseFileBlocks 往返一致', () => {
  const files = [
    { name: 'a.txt', size: 5, content: 'hello', lines: 1 },
    { name: 'b.ts', size: 12, content: 'const x = 1;\nconst y = 2;', lines: 2 }
  ];
  const built = buildFileBlocks(files);
  assert.match(built, /<<<FILE[^>]*>>>/);
  const parsed = parseFileBlocks(`${built}\n\n用户问题`);
  assert.equal(parsed.files.length, 2);
  assert.equal(parsed.files[0].name, 'a.txt');
  assert.equal(parsed.files[0].content, 'hello');
  assert.equal(parsed.files[1].name, 'b.ts');
  assert.equal(parsed.files[1].content, 'const x = 1;\nconst y = 2;');
  assert.equal(parsed.text, '用户问题');
});
