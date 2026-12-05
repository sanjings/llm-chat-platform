import { Readable } from 'node:stream';
import { classifyStreamError } from './chat-stream-events';
import {
  appendQuotaNotice,
  attachUpstreamHttpBody,
  isQuotaExhausted,
  QUOTA_EXHAUSTED_CODE,
  QUOTA_EXHAUSTED_MESSAGE,
  quotaExhaustedMessage
} from './quota-exhausted';

describe('quota exhausted detection', () => {
  it('recognizes common upstream quota payloads and not generic 403 or key errors', () => {
    expect(isQuotaExhausted({ error: { message: 'Free quota exhausted', code: 'Arrearage' } })).toBe(true);
    expect(isQuotaExhausted('Insufficient Balance')).toBe(true);
    expect(isQuotaExhausted({ error: { type: 'cc_quota', code: 'insufficient_balance' } })).toBe(true);
    expect(isQuotaExhausted({ upstreamBody: '{"error":{"message":"Free quota exhausted"}}' })).toBe(true);
    expect(isQuotaExhausted({ message: '余额不足' })).toBe(true);
    expect(isQuotaExhausted({ response: { status: 403, data: { message: 'Invalid API key' } } })).toBe(false);
    expect(isQuotaExhausted({ response: { status: 403 }, message: 'Request failed with status code 403' })).toBe(false);
    expect(isQuotaExhausted({ code: 'ETIMEDOUT', message: 'timeout of 120000ms exceeded' })).toBe(false);
  });

  it('classifies quota failures separately from generic upstream errors', () => {
    const quota = classifyStreamError({
      message: 'Request failed with status code 403',
      upstreamBody: JSON.stringify({ error: { message: 'Free quota exhausted', code: 'Arrearage' } }),
      upstreamStatus: 403
    });
    expect(quota).toEqual({ code: QUOTA_EXHAUSTED_CODE, message: QUOTA_EXHAUSTED_MESSAGE });
    expect(classifyStreamError(new Error('upstream 5xx'))).toEqual({
      code: 'upstream_error',
      message: 'AI 服务响应失败，请稍后重试'
    });
    expect(classifyStreamError(Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' })).code).toBe(
      'timeout'
    );
  });

  it('reads a streamed axios error body so 403 quota text is not lost', async () => {
    const error = {
      message: 'Request failed with status code 403',
      response: {
        status: 403,
        data: Readable.from([Buffer.from(JSON.stringify({ error: { message: 'Free quota exhausted' } }))])
      }
    };
    const attached = (await attachUpstreamHttpBody(error)) as { upstreamBody?: string; upstreamStatus?: number };
    expect(attached.upstreamStatus).toBe(403);
    expect(attached.upstreamBody).toContain('Free quota exhausted');
    expect(isQuotaExhausted(attached)).toBe(true);
  });

  it('appends the quota notice so a partial reply is not mistaken for success after refresh', () => {
    expect(appendQuotaNotice('')).toBe(QUOTA_EXHAUSTED_MESSAGE);
    expect(appendQuotaNotice('已经生成的正文')).toBe(`已经生成的正文\n\n${QUOTA_EXHAUSTED_MESSAGE}`);
    expect(appendQuotaNotice(`已经生成的正文\n\n${QUOTA_EXHAUSTED_MESSAGE}`)).toBe(
      `已经生成的正文\n\n${QUOTA_EXHAUSTED_MESSAGE}`
    );
  });
});

describe('key source and invalid api key classification', () => {
  it('keeps the locked quota sentence and distinguishes user vs platform when known', () => {
    expect(quotaExhaustedMessage()).toBe(QUOTA_EXHAUSTED_MESSAGE);
    expect(quotaExhaustedMessage('user')).toContain(QUOTA_EXHAUSTED_MESSAGE);
    expect(quotaExhaustedMessage('user')).toContain('你配置的 API Key');
    expect(quotaExhaustedMessage('platform')).toContain(QUOTA_EXHAUSTED_MESSAGE);
    expect(quotaExhaustedMessage('platform')).toContain('平台密钥');
    expect(quotaExhaustedMessage('user')).not.toMatch(/无效|被拒绝/);
    expect(classifyStreamError({ message: 'Insufficient Balance' }, { keySource: 'user' })).toEqual({
      code: QUOTA_EXHAUSTED_CODE,
      message: quotaExhaustedMessage('user')
    });
  });

  it('classifies invalid keys separately from quota and generic 403', () => {
    expect(classifyStreamError({ message: 'Invalid API key', status: 401 }, { keySource: 'user' })).toEqual({
      code: 'invalid_api_key',
      message: '你配置的 API Key 无效或已被拒绝，请在设置中更新后再试。'
    });
    expect(
      classifyStreamError({ message: 'Unauthorized', response: { status: 401 } }, { keySource: 'platform' })
    ).toEqual({
      code: 'invalid_api_key',
      message: '平台密钥无效或已被拒绝，暂时无法完成本次回复。'
    });
    expect(
      classifyStreamError({ message: 'Request failed with status code 403', response: { status: 403 } }).code
    ).not.toBe('invalid_api_key');
    expect(
      classifyStreamError({ message: 'Request failed with status code 403', response: { status: 403 } }).code
    ).not.toBe(QUOTA_EXHAUSTED_CODE);
  });
});
