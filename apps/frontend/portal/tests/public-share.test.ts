import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildPublicSharePath,
  buildPublicShareUrl,
  fetchPublicShare,
  parsePublicShareData,
  PUBLIC_SHARE_GENERIC_ERROR_MESSAGE,
  PUBLIC_SHARE_NETWORK_ERROR_MESSAGE,
  PUBLIC_SHARE_NOT_FOUND_MESSAGE,
  PUBLIC_SHARE_RATE_LIMIT_MESSAGE
} from '../src/services/api/sharePublic.ts';
import { formatShareTimestamp, resolveSharePageState, SHARE_PAGE_COPY } from '../src/views/share/shareState.ts';

const withMockFetch = async (
  handler: (url: string, init?: RequestInit) => Promise<Response> | Response,
  run: (calls: Array<{ url: string; init?: RequestInit }>) => Promise<void>
) => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  try {
    await run(calls);
  } finally {
    globalThis.fetch = originalFetch;
  }
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });

test('fetchPublicShare 使用独立原生 fetch，不带 Authorization 并白名单清洗公开快照', async () => {
  await withMockFetch(
    () =>
      jsonResponse({
        code: 200,
        message: 'success',
        data: {
          title: '公开分享标题',
          createdAt: '2027-01-02T08:00:00.000Z',
          userId: 'private-user-id',
          systemPrompt: 'SECRET SYSTEM PROMPT',
          messages: [
            {
              role: 'user',
              content: '问题',
              reasoning: null,
              modelId: null,
              createTime: '2027-01-02T08:00:01.000Z',
              apiKey: 'sk-secret',
              promptTokens: 12
            },
            {
              role: 'assistant',
              content: '回答',
              reasoning: '思考过程',
              modelId: 'qwen3.7-plus',
              createTime: '2027-01-02T08:00:02.000Z',
              phone: '13800000000'
            },
            { role: 'system', content: '不应公开的系统消息' }
          ]
        }
      }),
    async (calls) => {
      const result = await fetchPublicShare('token/with spaces');
      assert.equal(result.status, 'ok');
      if (result.status !== 'ok') return;
      assert.deepEqual(result.data, {
        title: '公开分享标题',
        createdAt: '2027-01-02T08:00:00.000Z',
        messages: [
          {
            role: 'user',
            content: '问题',
            reasoning: null,
            modelId: null,
            createTime: '2027-01-02T08:00:01.000Z'
          },
          {
            role: 'assistant',
            content: '回答',
            reasoning: '思考过程',
            modelId: 'qwen3.7-plus',
            createTime: '2027-01-02T08:00:02.000Z'
          }
        ]
      });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, '/api/share/token%2Fwith%20spaces');
      assert.equal(calls[0].init?.method, 'GET');
      assert.equal(calls[0].init?.credentials, 'omit');
      const headerNames = Object.keys(calls[0].init?.headers ?? {}).map((key) => key.toLowerCase());
      assert.equal(headerNames.includes('authorization'), false);
      assert.equal(calls[0].init?.cache, 'no-store');
    }
  );
});

test('404（HTTP 状态或业务 envelope）统一返回克制失效态文案，不泄露探测差异', async () => {
  for (const response of [
    jsonResponse({ code: 404, message: '分享链接不存在或已被作者撤销', data: null }, 200),
    jsonResponse({ code: 404, message: 'SHARE_TOKEN_NOT_FOUND_DETAIL', data: null }, 404),
    new Response('<html>not found</html>', { status: 404, headers: { 'Content-Type': 'text/html' } })
  ]) {
    await withMockFetch(
      () => response.clone(),
      async () => {
        const result = await fetchPublicShare('missing-token');
        assert.deepEqual(result, { status: 'not_found', message: PUBLIC_SHARE_NOT_FOUND_MESSAGE });
      }
    );
  }
  const page = resolveSharePageState({ status: 'not_found', message: PUBLIC_SHARE_NOT_FOUND_MESSAGE });
  assert.equal(page.kind, 'not_found');
  if (page.kind === 'not_found') {
    assert.equal(page.title, SHARE_PAGE_COPY.notFound.title);
    assert.equal(page.description, SHARE_PAGE_COPY.notFound.description);
  }
});

test('429（HTTP 状态或业务 envelope）返回友好限流状态而不是 404', async () => {
  for (const response of [
    jsonResponse({ code: 429, message: PUBLIC_SHARE_RATE_LIMIT_MESSAGE, data: null }, 200),
    jsonResponse({ code: 429, message: PUBLIC_SHARE_RATE_LIMIT_MESSAGE, data: null }, 429)
  ]) {
    await withMockFetch(
      () => response.clone(),
      async () => {
        const result = await fetchPublicShare('limited-token');
        assert.deepEqual(result, { status: 'rate_limited', message: PUBLIC_SHARE_RATE_LIMIT_MESSAGE });
      }
    );
  }
  const page = resolveSharePageState({ status: 'rate_limited', message: PUBLIC_SHARE_RATE_LIMIT_MESSAGE });
  assert.equal(page.kind, 'rate_limited');
  if (page.kind === 'rate_limited') {
    assert.match(page.title, /访问过于频繁/);
    assert.match(page.description, /稍后再试/);
  }
});

test('网络异常、服务错误与非法快照结构降级为可重试错误态，空 token 不发请求', async () => {
  let called = 0;
  await withMockFetch(
    () => {
      called += 1;
      throw new Error('network');
    },
    async () => {
      assert.deepEqual(await fetchPublicShare('token'), {
        status: 'error',
        message: PUBLIC_SHARE_NETWORK_ERROR_MESSAGE
      });
      assert.equal(called, 1);
    }
  );
  await withMockFetch(
    () => jsonResponse({ code: 500, message: '服务繁忙', data: null }, 200),
    async () => {
      assert.deepEqual(await fetchPublicShare('token'), { status: 'error', message: '服务繁忙' });
    }
  );
  await withMockFetch(
    () =>
      jsonResponse(
        { code: 200, data: { title: 'bad', createdAt: 'now', messages: [{ role: 'system', content: 'x' }] } },
        200
      ),
    async () => {
      assert.deepEqual(await fetchPublicShare('token'), {
        status: 'error',
        message: PUBLIC_SHARE_GENERIC_ERROR_MESSAGE
      });
    }
  );
  const beforeEmpty = called;
  await withMockFetch(
    async () => {
      called += 1;
      return jsonResponse({ code: 200, data: null }, 200);
    },
    async () => {
      assert.deepEqual(await fetchPublicShare('   '), { status: 'not_found', message: PUBLIC_SHARE_NOT_FOUND_MESSAGE });
      assert.equal(called, beforeEmpty);
    }
  );
  assert.equal(parsePublicShareData({ title: 't', createdAt: 'now', messages: [] }), null);
  assert.equal(parsePublicShareData({ title: 't', createdAt: 'now', messages: [{ role: 'user', content: 1 }] }), null);
});

test('已生成分享链接路径与完整 URL 正确编码', () => {
  assert.equal(buildPublicSharePath('abc_123-XYZ'), '/share/abc_123-XYZ');
  assert.equal(buildPublicSharePath('a/b c'), '/share/a%2Fb%20c');
  assert.equal(buildPublicShareUrl('abc_123', 'https://vento.example.com/'), 'https://vento.example.com/share/abc_123');
  assert.equal(buildPublicShareUrl('abc_123', 'https://vento.example.com'), 'https://vento.example.com/share/abc_123');
});

test('ready 页面状态与时间格式化覆盖合法及非法时间', () => {
  const data = {
    title: '标题',
    createdAt: '2027-01-02T08:00:00.000Z',
    messages: [{ role: 'user' as const, content: 'hi', reasoning: null, modelId: null, createTime: null }]
  };
  const page = resolveSharePageState({ status: 'ok', data });
  assert.deepEqual(page, { kind: 'ready', data });
  assert.equal(formatShareTimestamp('bad'), '');
  assert.equal(formatShareTimestamp(null), '');
  assert.match(formatShareTimestamp('2027-01-02T08:00:00.000Z'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});
