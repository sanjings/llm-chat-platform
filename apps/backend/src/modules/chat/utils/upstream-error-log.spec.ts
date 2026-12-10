import { extractSafeUpstreamError, formatSafeUpstreamErrorForLog, sanitizeLogUrl } from './upstream-error-log';

describe('upstream-error-log 脱敏工具', () => {
  it('仅提取 status、code、去参 URL 与精简 message，绝不输出 Authorization Bearer 凭据', () => {
    const token = 'sk-synth-secret-credential-123456';
    const axiosLikeError = Object.assign(new Error('Request failed with status code 401'), {
      code: 'ERR_BAD_REQUEST',
      response: { status: 401, data: { error: { message: 'invalid api key' } } },
      config: {
        url: 'https://api.deepseek.com/v1/chat/completions?api_key=sk-query-leak-9999&trace=1',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      }
    });

    const summary = extractSafeUpstreamError(axiosLikeError);
    expect(summary).toEqual({
      status: 401,
      code: 'ERR_BAD_REQUEST',
      url: 'https://api.deepseek.com/v1/chat/completions',
      message: 'Request failed with status code 401'
    });

    const formatted = formatSafeUpstreamErrorForLog(axiosLikeError);
    expect(formatted).toContain('status=401');
    expect(formatted).toContain('code=ERR_BAD_REQUEST');
    expect(formatted).toContain('url=https://api.deepseek.com/v1/chat/completions');
    expect(formatted).not.toContain(token);
    expect(formatted).not.toContain('sk-query-leak-9999');
    expect(formatted).not.toContain('Authorization');
    expect(formatted).not.toContain('api_key');
  });

  it('会清洗错误消息中意外带出的 Bearer 凭据与 URL 中的 userinfo/query', () => {
    const leaked = new Error('Upstream rejected Bearer sk-inline-leak-7777');
    const formatted = formatSafeUpstreamErrorForLog(leaked);
    expect(formatted).not.toContain('sk-inline-leak-7777');
    expect(formatted).toContain('Bearer [REDACTED]');

    expect(sanitizeLogUrl('/chat/completions?key=secret#frag', 'https://user:pass@dashscope.aliyuncs.com/v1')).toBe(
      'https://dashscope.aliyuncs.com/chat/completions'
    );
    expect(sanitizeLogUrl('/relative/path?token=abc')).toBe('/relative/path');
  });
});
