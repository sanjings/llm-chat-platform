import { DEFAULT_SESSION_TITLE, deriveSessionTitle, SESSION_TITLE_MAX_LENGTH, stripFileBlocks } from './session-title';

describe('session-title 首条消息标题清洗', () => {
  it('有正文时取首个非空行并限制 20 字', () => {
    expect(deriveSessionTitle('  排查 502 上游连接超时  ')).toBe('排查 502 上游连接超时');
    expect(deriveSessionTitle('\n\n第一行正文\n第二行正文')).toBe('第一行正文');
    expect(deriveSessionTitle('这是一个非常非常长的会话题目用来验证截断到二十个字以内是否正确处理完')).toBe(
      '这是一个非常非常长的会话题目用来验证截断'
    );
    expect(Array.from(deriveSessionTitle('一二三四五六七八九十一二三四五六七八九十一')).length).toBe(
      SESSION_TITLE_MAX_LENGTH
    );
  });

  it('纯单文件发送无正文时生成「分析 <文件名>」，超长截断在 20 字内', () => {
    const single = `<<<FILE name="server-error.log" size="49356" lines="1204">>>\nline content\n<<<END FILE>>>`;
    expect(deriveSessionTitle(single)).toBe('分析 server-error.log');

    const longName = `<<<FILE name="a-very-long-application-server-error-dump.log" size="10" lines="1">>>\nlog\n<<<END FILE>>>`;
    const title = deriveSessionTitle(longName);
    expect(title.startsWith('分析 a-very-long-')).toBe(true);
    expect(Array.from(title).length).toBeLessThanOrEqual(20);
  });

  it('纯多文件发送无正文时保留「等 N 个文件」并截断首文件名', () => {
    const multi = [
      '<<<FILE name="server-error.log" size="49356" lines="1204">>>\nlog\n<<<END FILE>>>',
      '<<<FILE name="gateway.conf" size="120" lines="10">>>\nconf\n<<<END FILE>>>'
    ].join('\n\n');
    const title = deriveSessionTitle(multi);
    expect(Array.from(title).length).toBeLessThanOrEqual(20);
    expect(title).toBe('分析 server-er 等 2 个文件');
    expect(title).not.toMatch(/<<<|>>>/);
  });

  it('图文混合优先取正文首行，纯多文件短名完整保留', () => {
    const mixed = `帮我分析这个日志\n\n<<<FILE name="server-error.log" size="100" lines="2">>>\nlog\n<<<END FILE>>>`;
    expect(deriveSessionTitle(mixed)).toBe('帮我分析这个日志');

    const shortMulti = [
      '<<<FILE name="a.ts" size="10" lines="1">>>\nx\n<<<END FILE>>>',
      '<<<FILE name="b.ts" size="10" lines="1">>>\ny\n<<<END FILE>>>'
    ].join('\n\n');
    expect(deriveSessionTitle(shortMulti)).toBe('分析 a.ts 等 2 个文件');
  });

  it('剥离残缺孤立文件头与孤立结束标记，不向标题泄漏协议标记', () => {
    const orphanHeader = `<<<FILE name="broken.ts" size="10" lines="1">>>\nconst a = 1;`;
    expect(deriveSessionTitle(orphanHeader)).toBe('分析 broken.ts');

    expect(deriveSessionTitle('<<<END FILE>>>')).toBe(DEFAULT_SESSION_TITLE);
    expect(deriveSessionTitle('  \n\t  ')).toBe(DEFAULT_SESSION_TITLE);
    expect(deriveSessionTitle(undefined)).toBe(DEFAULT_SESSION_TITLE);
    expect(deriveSessionTitle('')).toBe(DEFAULT_SESSION_TITLE);
  });

  it('正文保留尖括号，文件名清洗尖括号，控制字符仍清理', () => {
    const title = deriveSessionTitle('\u0007\u001b<b>排查</b>接口\u0000超时');
    // eslint-disable-next-line no-control-regex
    expect(title).not.toMatch(/[\u0000-\u001f]/);
    expect(title).toBe('<b>排查</b>接口 超时');

    expect(deriveSessionTitle('如何实现 Promise<void>')).toBe('如何实现 Promise<void>');

    const withAngleFileName = '<<<FILE name="a<b.ts" size="1" lines="1">>>\nx\n<<<END FILE>>>';
    expect(deriveSessionTitle(withAngleFileName)).toBe('分析 a b.ts');
    expect(deriveSessionTitle(withAngleFileName)).not.toMatch(/[<>]/);
  });

  it('兼容无闭合 >>> 的截断文件头', () => {
    expect(deriveSessionTitle('<<<FILE name="broken.txt"')).toBe('分析 broken.txt');
    expect(deriveSessionTitle('<<<FILE name="broken.txt"\n取消发送前的正文')).toBe('分析 broken.txt');
  });

  it('stripFileBlocks 同时返回正文与全部文件名（含孤立头）', () => {
    const raw = `提问文字\n\n<<<FILE name="a.ts" size="1" lines="1">>>\ncode\n<<<END FILE>>>\n<<<FILE name="b.css" size="1" lines="1">>>\norphan`;
    const result = stripFileBlocks(raw);
    expect(result.fileNames).toEqual(['a.ts', 'b.css']);
    expect(result.text.trim()).toBe('提问文字');
  });
});
