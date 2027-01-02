import { stripFileBlocksToSummary } from './file-block-sanitize';

describe('stripFileBlocksToSummary', () => {
  it('returns plain text unchanged', () => {
    expect(stripFileBlocksToSummary('普通对话内容')).toBe('普通对话内容');
    expect(stripFileBlocksToSummary('')).toBe('');
  });

  it('replaces complete file blocks with pure filename summaries', () => {
    const raw =
      '帮我排查\n\n<<<FILE name="server-error.log" size="100" lines="12">>>\nsecret raw log\n<<<END FILE>>>\n' +
      '<<<FILE name=\'b.ts\' size="1" lines="1">>>\nconst x = 1\n<<<END FILE>>>';

    const cleaned = stripFileBlocksToSummary(raw);

    expect(cleaned).toContain('[文件：server-error.log]');
    expect(cleaned).toContain('[文件：b.ts]');
    expect(cleaned).not.toContain('secret raw log');
    expect(cleaned).not.toContain('const x = 1');
    expect(cleaned).not.toContain('<<<FILE');
    expect(cleaned).not.toContain('<<<END FILE>>>');
  });

  it('replaces orphan headers and their raw tail with filename summaries', () => {
    const cleaned = stripFileBlocksToSummary('正文\n<<<FILE name="broken.ts" size="10" lines="2">>>\nconst token = 1;');
    expect(cleaned).toContain('正文');
    expect(cleaned).toContain('[文件：broken.ts]');
    expect(cleaned).not.toContain('const token');
    expect(cleaned).not.toContain('<<<FILE');
  });

  it('removes stray end markers and sanitizes unusual filenames', () => {
    const cleaned = stripFileBlocksToSummary(
      '前文<<<END FILE>>> <<<FILE name="a<b\nname.ts" size="1" lines="1">>>\nx\n<<<END FILE>>>'
    );
    expect(cleaned).not.toContain('<<<END FILE>>>');
    expect(cleaned).not.toContain('<<<FILE');
    expect(cleaned).toContain('[文件：a b name.ts]');
  });

  it('falls back to a generic filename for anonymous or malformed blocks', () => {
    expect(stripFileBlocksToSummary('<<<FILE>>>\nraw\n<<<END FILE>>>')).toBe('[文件：文件]');
    expect(stripFileBlocksToSummary('<<<FILE name="x.ts">>> orphan raw')).toBe('[文件：x.ts]');
  });
});
