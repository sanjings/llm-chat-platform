import { BadGatewayException, BadRequestException, ConflictException, HttpException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { of, Subject, throwError } from 'rxjs';
import { encryptSecret } from 'src/common/crypto/secret-box';
import { SessionService } from 'src/modules/session/services/session.service';
import { ChatDto } from '../dtos/chat.dto';
import { quotaExhaustedMessage, QUOTA_EXHAUSTED_MESSAGE } from '../utils/quota-exhausted';
import { ChatController } from '../controllers/chat.controller';
import { ActiveStreamRegistry } from '../utils/active-stream-registry';
import {
  ChatService,
  buildCompressProviderBody,
  buildContextSummarySystemMessage,
  buildProviderChatBody,
  isStreamOptionsUnsupportedError,
  resolveContextBudget,
  resolveFrontendModel,
  resolveModelMaxTokens,
  resolveModelThinkingMode
} from './chat.services';

const ENV_KEYS = [
  'LLM_PROVIDER',
  'LLM_API_KEY',
  'LLM_MODEL',
  'DASHSCOPE_API_KEY',
  'DEEPSEEK_API_KEY',
  'LLM_DASHSCOPE_MODELS',
  'LLM_DEEPSEEK_MODELS',
  'LLM_MAX_TOKENS',
  'LLM_INCLUDE_USAGE',
  'LLM_CONTEXT_MAX_MESSAGES',
  'LLM_CONTEXT_MAX_CHARS'
] as const;

const OFFICIAL_MODEL_IDS = ['qwen3.8-max', 'qwen3.7-plus', 'qwen3.8-flash', 'deepseek-flash', 'deepseek-v4-pro'];

const snapshotEnv = () => {
  const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  return saved;
};

const restoreEnv = (saved: ReturnType<typeof snapshotEnv>) => {
  for (const key of ENV_KEYS) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};

const clearLlmEnv = () => {
  for (const key of ENV_KEYS) delete process.env[key];
};

describe('chat model routing', () => {
  const saved = snapshotEnv();

  afterEach(() => {
    restoreEnv(saved);
  });

  const emptyProviderKeys = {
    userProviderKey: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null)
    }
  };
  const service = () =>
    new ChatService({} as never, emptyProviderKeys as never, {} as never, new ActiveStreamRegistry());

  it('lists the built-in catalog and default model when no override is set', async () => {
    clearLlmEnv();
    const body = await new ChatController(service(), new ActiveStreamRegistry()).listModels({ sub: 'user-1' } as never);
    expect(body.defaultModelId).toBe('qwen3.7-plus');
    expect(body.models.map((item) => item.id)).toEqual(OFFICIAL_MODEL_IDS);
    expect(body.models.map((item) => item.provider)).toEqual([
      'dashscope',
      'dashscope',
      'dashscope',
      'openai_compatible',
      'openai_compatible'
    ]);
    expect(body.models.map((item) => item.thinkingMode)).toEqual([
      'optional',
      'optional',
      'optional',
      'optional',
      'optional'
    ]);
    expect(body.models.every((item) => item.defaultThinking)).toBe(true);
  });

  it('enables only the provider whose key is configured', () => {
    clearLlmEnv();
    process.env.LLM_PROVIDER = 'dashscope';
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';

    const models = service().listSelectableModels();
    const qwen = models.find((item) => item.id === 'qwen3.7-plus');
    const deepseek = models.find((item) => item.id === 'deepseek-flash');

    expect(qwen?.available).toBe(true);
    expect(qwen?.unavailableReason).toBeNull();
    expect(deepseek?.available).toBe(false);
    expect(deepseek?.unavailableReason).toContain('DeepSeek API Key');
    expect(deepseek?.unavailableReason).not.toContain('暂未开放');
  });

  it('uses LLM_API_KEY only for the default provider', () => {
    clearLlmEnv();
    process.env.LLM_PROVIDER = 'deepseek';
    process.env.LLM_API_KEY = 'deepseek-key';

    const models = service().listSelectableModels();
    expect(models.find((item) => item.id === 'deepseek-v4-pro')?.available).toBe(true);
    expect(models.find((item) => item.id === 'qwen3.8-max')?.available).toBe(false);
    expect(models.find((item) => item.id === 'qwen3.8-max')?.unavailableReason).toContain('通义 DashScope');
  });

  it('allows both providers when both dedicated keys exist', () => {
    clearLlmEnv();
    process.env.LLM_PROVIDER = 'dashscope';
    process.env.LLM_API_KEY = 'dashscope-default';
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    process.env.DEEPSEEK_API_KEY = 'deepseek-key';

    const models = service().listSelectableModels();
    expect(models.every((item) => item.available)).toBe(true);
  });

  it('maps selectable and legacy model ids onto the right upstream', () => {
    expect(resolveFrontendModel('qwen3.7-plus', { provider: 'openai_compatible', model: 'deepseek-flash' })).toEqual({
      provider: 'dashscope',
      model: 'qwen3.7-plus'
    });
    expect(resolveFrontendModel('deepseek-v4-pro', { provider: 'dashscope', model: 'qwen3.7-plus' })).toEqual({
      provider: 'openai_compatible',
      model: 'deepseek-v4-pro'
    });
    expect(resolveFrontendModel('deepseek-chat', { provider: 'dashscope', model: 'qwen3.7-plus' })).toEqual({
      provider: 'openai_compatible',
      model: 'deepseek-flash'
    });
    expect(resolveFrontendModel('qwen-max', { provider: 'openai_compatible', model: 'deepseek-flash' })).toEqual({
      provider: 'dashscope',
      model: 'qwen-max'
    });
    expect(resolveFrontendModel('custom-model', { provider: 'dashscope', model: 'qwen3.7-plus' })).toEqual({
      provider: 'dashscope',
      model: 'custom-model'
    });
    expect(resolveFrontendModel(undefined, { provider: 'dashscope', model: 'qwen3.7-plus' })).toEqual({
      provider: 'dashscope',
      model: 'qwen3.7-plus'
    });
    expect(resolveFrontendModel('qwen3.8-27b', { provider: 'openai_compatible', model: 'deepseek-flash' })).toEqual({
      provider: 'dashscope',
      model: 'qwen3.8-27b'
    });
    expect(resolveFrontendModel('deepseek-custom', { provider: 'dashscope', model: 'qwen3.7-plus' })).toEqual({
      provider: 'openai_compatible',
      model: 'deepseek-custom'
    });
    expect(
      resolveFrontendModel('qwen3.7-plus', { provider: 'openai_compatible', model: 'deepseek-flash' }, [
        { id: 'qwen3.8-flash', provider: 'dashscope', model: 'qwen3.8-flash' }
      ])
    ).toEqual({ provider: 'dashscope', model: 'qwen3.7-plus' });
    expect(
      resolveFrontendModel('deepseek-chat', { provider: 'dashscope', model: 'qwen3.7-plus' }, [
        { id: 'deepseek-chat', provider: 'openai_compatible', model: 'deepseek-chat' }
      ])
    ).toEqual({ provider: 'openai_compatible', model: 'deepseek-chat' });
  });

  it('enables thinking only for reasoning models and keeps the previous request shape', () => {
    clearLlmEnv();
    const messages = [{ role: 'user', content: '你好' }];

    expect(buildProviderChatBody('dashscope', 'qwen3.7-plus', messages)).toEqual({
      model: 'qwen3.7-plus',
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 16384,
      temperature: 0.7,
      enable_thinking: true
    });
    expect(buildProviderChatBody('dashscope', 'qwen3.8-max', messages).enable_thinking).toBe(true);
    expect(buildProviderChatBody('dashscope', 'qwen3.8-flash', messages).enable_thinking).toBe(true);

    const legacyQwen = buildProviderChatBody('dashscope', 'qwen-max', messages);
    expect(legacyQwen).toMatchObject({ temperature: 0.7, max_tokens: 8192, stream: true });
    expect(legacyQwen).not.toHaveProperty('enable_thinking');
    expect(buildProviderChatBody('dashscope', 'qwen2.5-72b-instruct', messages)).not.toHaveProperty('enable_thinking');

    expect(buildProviderChatBody('openai_compatible', 'deepseek-v4-pro', messages)).toEqual({
      model: 'deepseek-v4-pro',
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 65536,
      thinking: { type: 'enabled' }
    });
    expect(buildProviderChatBody('openai_compatible', 'deepseek-flash', messages).thinking).toEqual({
      type: 'enabled'
    });

    const plain = buildProviderChatBody('openai_compatible', 'gpt-4o-mini', messages);
    expect(plain).toEqual({
      model: 'gpt-4o-mini',
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 8192
    });
    expect(plain).not.toHaveProperty('thinking');
    expect(plain).not.toHaveProperty('enable_thinking');
  });

  it('resolves thinking mode from provider and model as the single source of truth', () => {
    expect(resolveModelThinkingMode('dashscope', 'qwq-plus')).toBe('always');
    expect(resolveModelThinkingMode('dashscope', 'QWQ-32B')).toBe('always');
    expect(resolveModelThinkingMode('dashscope', 'qwen3.8-flash-thinking')).toBe('always');
    expect(resolveModelThinkingMode('dashscope', 'qwen3.7-plus')).toBe('optional');
    expect(resolveModelThinkingMode('dashscope', 'Qwen3.8-Max')).toBe('optional');
    expect(resolveModelThinkingMode('dashscope', 'qwen-max')).toBe('unsupported');
    expect(resolveModelThinkingMode('dashscope', 'qwen2.5-72b-instruct')).toBe('unsupported');
    expect(resolveModelThinkingMode('openai_compatible', 'deepseek-reasoner')).toBe('always');
    expect(resolveModelThinkingMode('openai_compatible', 'DeepSeek-Reasoner')).toBe('always');
    expect(resolveModelThinkingMode('openai_compatible', 'deepseek-v4-pro')).toBe('optional');
    expect(resolveModelThinkingMode('openai_compatible', 'gpt-4o-mini')).toBe('unsupported');
  });

  it('normalizes thinking parameters and max_tokens for always, optional, and unsupported models', () => {
    clearLlmEnv();
    const messages = [{ role: 'user', content: '你好' }];

    // always: enableThinking=false 仍强制开启，按线路取推理档 max_tokens
    expect(buildProviderChatBody('dashscope', 'qwq-plus', messages, false)).toEqual({
      model: 'qwq-plus',
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 16384,
      temperature: 0.7,
      enable_thinking: true
    });
    expect(buildProviderChatBody('openai_compatible', 'deepseek-reasoner', messages, false)).toEqual({
      model: 'deepseek-reasoner',
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 65536,
      thinking: { type: 'enabled' }
    });

    // optional: 默认开启；显式关闭时传关闭字段并使用 8192
    expect(buildProviderChatBody('dashscope', 'qwen3.7-plus', messages)).toMatchObject({
      enable_thinking: true,
      max_tokens: 16384
    });
    expect(buildProviderChatBody('dashscope', 'qwen3.7-plus', messages, false)).toEqual({
      model: 'qwen3.7-plus',
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 8192,
      temperature: 0.7,
      enable_thinking: false
    });
    expect(buildProviderChatBody('openai_compatible', 'deepseek-flash', messages, true)).toMatchObject({
      thinking: { type: 'enabled' },
      max_tokens: 65536
    });
    expect(buildProviderChatBody('openai_compatible', 'deepseek-flash', messages, false)).toEqual({
      model: 'deepseek-flash',
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 8192,
      thinking: { type: 'disabled' }
    });

    // unsupported: 即使误传 true 也不发送思考字段
    const unsupportedQwen = buildProviderChatBody('dashscope', 'qwen-max', messages, true);
    expect(unsupportedQwen).toEqual({
      model: 'qwen-max',
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 8192,
      temperature: 0.7
    });
    expect(unsupportedQwen).not.toHaveProperty('enable_thinking');
    const unsupportedOther = buildProviderChatBody('openai_compatible', 'gpt-4o-mini', messages, true);
    expect(unsupportedOther).toEqual({
      model: 'gpt-4o-mini',
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 8192
    });
    expect(unsupportedOther).not.toHaveProperty('thinking');

    // LLM_MAX_TOKENS 优先于思考档位默认值
    process.env.LLM_MAX_TOKENS = '12345';
    expect(buildProviderChatBody('openai_compatible', 'deepseek-flash', messages, false).max_tokens).toBe(12345);
    expect(buildProviderChatBody('dashscope', 'qwq-plus', messages, true).max_tokens).toBe(12345);
    expect(buildProviderChatBody('openai_compatible', 'gpt-4o-mini', messages, true).max_tokens).toBe(12345);
  });

  it('exposes thinkingMode and defaultThinking for overridden selectable models', () => {
    clearLlmEnv();
    process.env.LLM_DASHSCOPE_MODELS = 'qwq-plus,qwen3.7-plus,qwen-max';
    process.env.LLM_DEEPSEEK_MODELS = 'deepseek-reasoner,deepseek-flash,gpt-4o-mini';

    const models = service().listSelectableModels();
    expect(models.map((item) => [item.id, item.thinkingMode, item.defaultThinking])).toEqual([
      ['qwq-plus', 'always', true],
      ['qwen3.7-plus', 'optional', true],
      ['qwen-max', 'unsupported', false],
      ['deepseek-reasoner', 'always', true],
      ['deepseek-flash', 'optional', true],
      ['gpt-4o-mini', 'unsupported', false]
    ]);
  });

  it('uses per-model default max tokens, including unknown custom models', () => {
    clearLlmEnv();

    expect(resolveModelMaxTokens('qwen3.8-max')).toBe(16384);
    expect(resolveModelMaxTokens('qwen3.7-plus')).toBe(16384);
    expect(resolveModelMaxTokens('qwen3.8-flash')).toBe(16384);
    expect(resolveModelMaxTokens('qwen3.8-27b')).toBe(16384);
    expect(resolveModelMaxTokens('qwen3.8-max-0902')).toBe(16384);
    expect(resolveModelMaxTokens('deepseek-flash')).toBe(65536);
    expect(resolveModelMaxTokens('deepseek-v4-pro')).toBe(65536);
    expect(resolveModelMaxTokens('deepseek-custom')).toBe(65536);
    expect(resolveModelMaxTokens('qwen-max')).toBe(8192);
    expect(resolveModelMaxTokens('qwen2.5-72b-instruct')).toBe(8192);
    expect(resolveModelMaxTokens('custom-model')).toBe(8192);
  });

  it('lets LLM_MAX_TOKENS override every model and ignores invalid values', () => {
    clearLlmEnv();
    process.env.LLM_MAX_TOKENS = '12345';

    expect(resolveModelMaxTokens('qwen3.8-max')).toBe(12345);
    expect(resolveModelMaxTokens('deepseek-v4-pro')).toBe(12345);
    expect(resolveModelMaxTokens('qwen-max')).toBe(12345);

    process.env.LLM_MAX_TOKENS = 'abc';
    expect(resolveModelMaxTokens('qwen3.8-max')).toBe(16384);
    process.env.LLM_MAX_TOKENS = '0';
    expect(resolveModelMaxTokens('qwen3.8-max')).toBe(16384);
    process.env.LLM_MAX_TOKENS = '-1';
    expect(resolveModelMaxTokens('qwen3.8-max')).toBe(16384);
    process.env.LLM_MAX_TOKENS = '1.5';
    expect(resolveModelMaxTokens('qwen3.8-max')).toBe(16384);
    process.env.LLM_MAX_TOKENS = '';
    expect(resolveModelMaxTokens('qwen3.8-max')).toBe(16384);
    process.env.LLM_MAX_TOKENS = '9'.repeat(309); // Number('9…9') === Infinity
    expect(resolveModelMaxTokens('qwen3.8-max')).toBe(16384);
    process.env.LLM_MAX_TOKENS = String(Number.MAX_SAFE_INTEGER + 1);
    expect(resolveModelMaxTokens('qwen3.8-max')).toBe(16384);
  });

  it('keeps the built-in default when the list is overridden but LLM_MODEL is unset', async () => {
    clearLlmEnv();
    process.env.LLM_PROVIDER = 'deepseek';
    process.env.LLM_DASHSCOPE_MODELS = 'qwen3.8-27b,qwen3.8-flash';
    const body = await new ChatController(service(), new ActiveStreamRegistry()).listModels({ sub: 'user-1' } as never);
    expect(body.defaultModelId).toBe('deepseek-flash');
    expect(body.models.map((item) => item.id)).toEqual([
      'qwen3.8-27b',
      'qwen3.8-flash',
      'deepseek-flash',
      'deepseek-v4-pro'
    ]);
  });

  it('returns the overridden Tongyi list and LLM_MODEL as the default', async () => {
    clearLlmEnv();
    process.env.LLM_PROVIDER = 'dashscope';
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    process.env.LLM_DASHSCOPE_MODELS = ' qwen3.8-27b, qwen3.8-flash, qwen3.8-27b ,qwen3.8-max-0902 ';
    process.env.LLM_MODEL = 'qwen3.8-flash';

    const body = await new ChatController(service(), new ActiveStreamRegistry()).listModels({ sub: 'user-1' } as never);
    expect(body.defaultModelId).toBe('qwen3.8-flash');
    expect(body.models.map((item) => item.id)).toEqual([
      'qwen3.8-27b',
      'qwen3.8-flash',
      'qwen3.8-max-0902',
      'deepseek-flash',
      'deepseek-v4-pro'
    ]);
    expect(body.models.map((item) => item.provider)).toEqual([
      'dashscope',
      'dashscope',
      'dashscope',
      'openai_compatible',
      'openai_compatible'
    ]);

    const flash = body.models.find((item) => item.id === 'qwen3.8-flash');
    const deepseek = body.models.find((item) => item.id === 'deepseek-v4-pro');
    expect(flash?.available).toBe(true);
    expect(flash?.unavailableReason).toBeNull();
    expect(deepseek?.available).toBe(false);
    expect(deepseek?.unavailableReason).toContain('DeepSeek API Key');
  });

  it('replaces only the DeepSeek list when that override is set', () => {
    clearLlmEnv();
    process.env.LLM_DEEPSEEK_MODELS = 'deepseek-chat';
    const models = service().listSelectableModels();
    expect(models.map((item) => item.id)).toEqual(['qwen3.8-max', 'qwen3.7-plus', 'qwen3.8-flash', 'deepseek-chat']);
    expect(models.find((item) => item.id === 'deepseek-chat')?.provider).toBe('openai_compatible');
  });

  it('treats blank override variables as unset', () => {
    clearLlmEnv();
    process.env.LLM_DASHSCOPE_MODELS = ' , ';
    process.env.LLM_DEEPSEEK_MODELS = '';
    expect(
      service()
        .listSelectableModels()
        .map((item) => item.id)
    ).toEqual(OFFICIAL_MODEL_IDS);
    expect(service().defaultModelId()).toBe('qwen3.7-plus');
  });

  const createStreamChat = (boundModelId: string | null) => {
    const http = { post: jest.fn(() => of({ data: { on() {} } })) };
    const sessionService = {
      findSessionForChat: jest.fn(async () =>
        boundModelId === null ? { llmModelId: null } : { llmModelId: boundModelId }
      ),
      existSession: jest.fn(async () => boundModelId !== null),
      createSession: jest.fn(async () => ({ id: 'created-session' })),
      setSessionLlmModelIdIfNull: jest.fn(async () => undefined),
      setSessionLlmModelId: jest.fn(async () => undefined)
    };
    const prisma = {
      message: {
        create: jest.fn(async ({ data }: { data: { sessionId: string; role: 'USER'; content: string } }) => ({
          id: 101,
          sessionId: data.sessionId,
          role: data.role,
          content: data.content
        }))
      },
      userProviderKey: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null)
      }
    };
    const activeStreams = new ActiveStreamRegistry();
    const chat = new ChatService(sessionService as never, prisma as never, http as never, activeStreams);
    return { chat, http, sessionService, prisma, activeStreams };
  };

  type SentChatBody = {
    model: string;
    messages: { role: string; content: string }[];
    max_tokens: number;
  };

  const sentBody = (http: { post: jest.Mock }): SentChatBody => http.post.mock.calls[0][1] as SentChatBody;

  const dialogMessages = (count: number, content: (index: number) => string) =>
    Array.from({ length: count }, (_, index) => ({
      role: index === count - 1 ? 'user' : 'assistant',
      content: content(index)
    }));

  it('selects context budgets by model and lets env override each limit independently', () => {
    clearLlmEnv();

    expect(resolveContextBudget('qwen3.8-max')).toEqual({ maxMessages: 40, maxChars: 64000 });
    expect(resolveContextBudget('qwen3.8-27b')).toEqual({ maxMessages: 40, maxChars: 64000 });
    expect(resolveContextBudget('qwen3.8-max-0902')).toEqual({ maxMessages: 40, maxChars: 64000 });
    expect(resolveContextBudget('deepseek-flash')).toEqual({ maxMessages: 40, maxChars: 64000 });
    expect(resolveContextBudget('deepseek-v4-pro')).toEqual({ maxMessages: 40, maxChars: 64000 });
    expect(resolveContextBudget('qwen-max')).toEqual({ maxMessages: 24, maxChars: 24000 });
    expect(resolveContextBudget('qwen2.5-72b-instruct')).toEqual({ maxMessages: 24, maxChars: 24000 });
    expect(resolveContextBudget('custom-model')).toEqual({ maxMessages: 24, maxChars: 24000 });

    process.env.LLM_CONTEXT_MAX_MESSAGES = '7';
    expect(resolveContextBudget('qwen3.8-max')).toEqual({ maxMessages: 7, maxChars: 64000 });

    process.env.LLM_CONTEXT_MAX_CHARS = '9000';
    expect(resolveContextBudget('qwen-max')).toEqual({ maxMessages: 7, maxChars: 9000 });

    process.env.LLM_CONTEXT_MAX_MESSAGES = '0';
    process.env.LLM_CONTEXT_MAX_CHARS = '-2';
    expect(resolveContextBudget('qwen3.8-max')).toEqual({ maxMessages: 40, maxChars: 64000 });
    expect(resolveContextBudget('custom-model')).toEqual({ maxMessages: 24, maxChars: 24000 });
  });

  it('falls back to defaults when a context budget env is not a safe positive integer', () => {
    clearLlmEnv();
    const infinity = '9'.repeat(309);
    const unsafe = String(Number.MAX_SAFE_INTEGER + 1);

    for (const value of [infinity, unsafe, '', 'abc', '1.5', '-1', '0']) {
      process.env.LLM_CONTEXT_MAX_MESSAGES = value;
      process.env.LLM_CONTEXT_MAX_CHARS = value;
      expect(resolveContextBudget('qwen3.8-max')).toEqual({ maxMessages: 40, maxChars: 64000 });
      expect(resolveContextBudget('custom-model')).toEqual({ maxMessages: 24, maxChars: 24000 });
    }
  });

  it('keeps all dialog messages when within the modern model default budget', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, http } = createStreamChat(null);

    await chat.chatStream(
      'user-1',
      dialogMessages(30, (index) => `m${index}`),
      undefined,
      'qwen3.8-max'
    );

    expect(sentBody(http).messages).toHaveLength(30);
    expect(sentBody(http).max_tokens).toBe(16384);
  });

  it('keeps all system messages and only the latest 40 dialog messages for modern models', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, http } = createStreamChat(null);
    const messages = [
      { role: 'system', content: 'system-a' },
      { role: 'system', content: 'system-b' },
      ...dialogMessages(46, (index) => `m${index}`)
    ];

    await chat.chatStream('user-1', messages, undefined, 'qwen3.8-max');

    const sent = sentBody(http).messages;
    const dialog = sent.filter((item) => item.role !== 'system');
    expect(sent.filter((item) => item.role === 'system').map((item) => item.content)).toEqual(['system-a', 'system-b']);
    expect(dialog).toHaveLength(40);
    expect(dialog[dialog.length - 1].content).toBe('m45');
    expect(sent.some((item) => item.content === 'm0')).toBe(false);
  });

  it('applies the narrower context budget to legacy models', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, http } = createStreamChat(null);

    await chat.chatStream(
      'user-1',
      dialogMessages(30, (index) => `m${index}`),
      undefined,
      'qwen-max'
    );

    expect(sentBody(http).messages).toHaveLength(24);
    expect(sentBody(http).max_tokens).toBe(8192);
  });

  it('trims characters from the oldest dialog and never removes the final user prompt', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, http } = createStreamChat(null);
    const pad = (prefix: string) => prefix + 'x'.repeat(3000 - prefix.length);

    await chat.chatStream(
      'user-1',
      dialogMessages(30, (index) => pad(`m${index}`)),
      undefined,
      'qwen3.8-max'
    );

    const sent = sentBody(http).messages;
    expect(sent.reduce((sum, item) => sum + item.content.length, 0)).toBeLessThanOrEqual(64000);
    expect(sent).toHaveLength(21);
    expect(sent[sent.length - 1].content).toBe(pad('m29'));
    expect(sent.some((item) => item.content === pad('m0'))).toBe(false);
  });

  it('keeps the dialog when total characters exactly hit the budget', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, http } = createStreamChat(null);
    const messages = [
      { role: 'system', content: 's'.repeat(30000) },
      { role: 'user', content: 'u'.repeat(34000) }
    ];

    await chat.chatStream('user-1', messages, undefined, 'qwen3.8-max');

    expect(sentBody(http).messages).toHaveLength(2);
  });

  it('stops trimming when only system and the final user prompt remain', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    process.env.LLM_CONTEXT_MAX_CHARS = '100';
    const { chat, http } = createStreamChat(null);
    const messages = [
      { role: 'system', content: 's'.repeat(80) },
      { role: 'user', content: 'u'.repeat(80) }
    ];

    await chat.chatStream('user-1', messages, undefined, 'qwen3.8-max');

    const sent = sentBody(http).messages;
    expect(sent).toHaveLength(2);
    expect(sent[0].role).toBe('system');
    expect(sent[1]).toEqual({ role: 'user', content: 'u'.repeat(80) });
  });

  it('applies LLM_CONTEXT_MAX_MESSAGES from env to the request payload', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    process.env.LLM_CONTEXT_MAX_MESSAGES = '2';
    const { chat, http } = createStreamChat(null);

    await chat.chatStream(
      'user-1',
      dialogMessages(5, (index) => `m${index}`),
      undefined,
      'qwen-max'
    );

    const sent = sentBody(http).messages;
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ role: 'user', content: 'm4' });
  });

  it('calls dashscope for an override model that is not in the built-in catalog', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    process.env.LLM_DASHSCOPE_MODELS = 'qwen3.8-27b,qwen3.8-flash,qwen3.8-max-0902';
    process.env.LLM_MODEL = 'qwen3.8-flash';

    const { chat, http, sessionService } = createStreamChat(null);
    await chat.chatStream('user-1', [{ role: 'user', content: '你好' }], undefined, 'qwen3.8-27b');

    expect(sessionService.createSession).toHaveBeenCalledWith('user-1', '你好', 'qwen3.8-27b');
    expect(http.post).toHaveBeenCalledWith(
      'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
      expect.objectContaining({ model: 'qwen3.8-27b', stream: true, enable_thinking: true }),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer dashscope-key' })
      })
    );
  });

  it('continues a session bound to a model that is no longer selectable', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    process.env.LLM_DASHSCOPE_MODELS = 'qwen3.8-27b,qwen3.8-flash,qwen3.8-max-0902';
    process.env.LLM_MODEL = 'qwen3.8-flash';

    const { chat, http, sessionService } = createStreamChat('qwen3.7-plus');
    expect(chat.listSelectableModels().map((item) => item.id)).not.toContain('qwen3.7-plus');

    const result = await chat.chatStream('user-1', [{ role: 'user', content: '继续' }], 'session-1', 'qwen3.7-plus');

    expect(result.provider).toBe('dashscope');
    expect(result.sessionId).toBe('session-1');
    expect(result.modelId).toBe('qwen3.7-plus');
    expect(sessionService.createSession).not.toHaveBeenCalled();
    expect(sessionService.setSessionLlmModelIdIfNull).not.toHaveBeenCalled();
    expect(sessionService.setSessionLlmModelId).toHaveBeenCalledWith('session-1', 'user-1', 'qwen3.7-plus');
    expect(http.post).toHaveBeenCalledWith(
      'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
      expect.objectContaining({ model: 'qwen3.7-plus', stream: true }),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer dashscope-key' })
      })
    );
  });

  it('switches a bound session model when the request explicitly passes a new model', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';

    const { chat, http, sessionService, prisma } = createStreamChat('qwen3.7-plus');
    const result = await chat.chatStream(
      'user-1',
      [{ role: 'user', content: '换个模型再问' }],
      'session-1',
      'qwen3.8-flash'
    );

    expect(result.modelId).toBe('qwen3.8-flash');
    expect(result.provider).toBe('dashscope');
    expect(result.sessionId).toBe('session-1');
    expect(http.post.mock.calls[0][1]).toMatchObject({ model: 'qwen3.8-flash' });
    expect(sessionService.setSessionLlmModelId).toHaveBeenCalledWith('session-1', 'user-1', 'qwen3.8-flash');
    expect(prisma.message.create.mock.calls[0][0].data).not.toHaveProperty('modelId');
  });

  it('rejects a switch to a model whose provider key is missing without touching the bound model', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';

    const { chat, http, sessionService, prisma } = createStreamChat('qwen3.7-plus');
    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '换到 DeepSeek' }], 'session-1', 'deepseek-v4-pro')
    ).rejects.toThrow('未配置 DeepSeek API Key');

    expect(http.post).not.toHaveBeenCalled();
    expect(prisma.message.create).not.toHaveBeenCalled();
    expect(sessionService.setSessionLlmModelId).not.toHaveBeenCalled();
    expect(sessionService.setSessionLlmModelIdIfNull).not.toHaveBeenCalled();
  });

  it('rejects a concurrent new stream when the session already has an active stream', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';

    const { chat, http, sessionService, prisma, activeStreams } = createStreamChat('qwen3.7-plus');
    activeStreams.set('session-1', { userId: 'user-1', cancel: jest.fn(async () => undefined) });

    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '并发再问' }], 'session-1', 'qwen3.7-plus')
    ).rejects.toBeInstanceOf(ConflictException);

    expect(http.post).not.toHaveBeenCalled();
    expect(prisma.message.create).not.toHaveBeenCalled();
    expect(sessionService.setSessionLlmModelId).not.toHaveBeenCalled();
  });

  it('keeps routing a bound non-catalog qwen model after the override is removed', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';

    const { chat, http } = createStreamChat('qwen3.8-27b');
    expect(chat.listSelectableModels().map((item) => item.id)).toEqual(OFFICIAL_MODEL_IDS);

    await chat.chatStream('user-1', [{ role: 'user', content: '继续' }], 'session-1', 'qwen3.8-27b');
    expect(http.post).toHaveBeenCalledWith(
      expect.stringContaining('dashscope.aliyuncs.com'),
      expect.objectContaining({ model: 'qwen3.8-27b' }),
      expect.any(Object)
    );
  });

  it('saves a quota notice and attaches sessionId when upstream returns 403 free quota exhausted', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, http, prisma } = createStreamChat(null);
    http.post.mockReturnValue(
      throwError(() => ({
        message: 'Request failed with status code 403',
        response: {
          status: 403,
          data: { error: { message: 'Free quota exhausted', code: 'Arrearage' } }
        }
      }))
    );

    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '你好' }], undefined, 'qwen3.8-flash')
    ).rejects.toMatchObject({ sessionId: 'created-session' });

    const contents = prisma.message.create.mock.calls.map(
      (call: [{ data: { role: string; content: string } }]) => call[0].data
    );
    expect(contents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'USER', content: '你好' }),
        expect.objectContaining({
          role: 'ASSISTANT',
          content: quotaExhaustedMessage('platform'),
          modelId: 'qwen3.8-flash'
        })
      ])
    );
    expect(contents.find((item: { role: string }) => item.role === 'USER')).not.toHaveProperty('modelId');
  });

  it('does not save a quota notice for a generic upstream 403', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, http, prisma } = createStreamChat(null);
    http.post.mockReturnValue(
      throwError(() => ({
        message: 'Request failed with status code 403',
        response: { status: 403, data: { error: { message: 'Invalid API key' } } }
      }))
    );

    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '你好' }], undefined, 'qwen3.8-flash')
    ).rejects.toMatchObject({ sessionId: 'created-session' });

    const roles = prisma.message.create.mock.calls.map((call: [{ data: { role: string } }]) => call[0].data.role);
    expect(roles).toEqual(['USER']);
  });

  it('returns the saved assistant message id for stream error reporting and skips empty saves', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const prisma = {
      message: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 22, ...data }))
      },
      userProviderKey: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null)
      }
    };
    const sessionService = {
      existSession: jest.fn(async () => true),
      findSessionForChat: jest.fn(async () => ({ llmModelId: null }))
    };
    const chat = new ChatService(sessionService as never, prisma as never, {} as never, new ActiveStreamRegistry());

    await expect(chat.saveAssistantMsg('user-1', 'session-1', '', '只思考')).resolves.toEqual({ id: 22 });
    expect(prisma.message.create).toHaveBeenCalledWith({
      data: { sessionId: 'session-1', role: 'ASSISTANT', content: '', reasoning: '只思考' }
    });

    prisma.message.create.mockClear();
    await expect(chat.saveAssistantMsg('user-1', 'session-1', '   ', ' ')).resolves.toBeNull();
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('persists Message.modelId on assistant messages only', async () => {
    clearLlmEnv();
    const prisma = {
      session: { findUnique: jest.fn(async () => ({ id: 'session-1', userId: 'user-1' })) },
      message: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 22, ...data }))
      }
    };
    const sessionService = {
      existSession: jest.fn(async () => true),
      findSessionForChat: jest.fn(async () => ({ llmModelId: 'qwen3.7-plus' }))
    };
    const chat = new ChatService(sessionService as never, prisma as never, {} as never, new ActiveStreamRegistry());

    await expect(chat.saveAssistantMsg('user-1', 'session-1', '新的回答', '思考', 'deepseek-v4-pro')).resolves.toEqual({
      id: 22
    });
    expect(prisma.message.create).toHaveBeenCalledWith({
      data: {
        sessionId: 'session-1',
        role: 'ASSISTANT',
        content: '新的回答',
        reasoning: '思考',
        modelId: 'deepseek-v4-pro'
      }
    });

    prisma.message.create.mockClear();
    await chat.sendMsg('user-1', 'user', '用户消息', 'session-1', {
      modelId: 'deepseek-v4-pro'
    });
    expect(prisma.message.create.mock.calls[0][0].data).not.toHaveProperty('modelId');
  });
});

describe('chat rewrite', () => {
  const createRewriteChat = (session: { llmModelId: string | null } | null = { llmModelId: 'qwen3.8-flash' }) => {
    const http = { post: jest.fn(() => of({ data: { on() {} } })) };
    const sessionService = {
      findSessionForChat: jest.fn(async () => session),
      existSession: jest.fn(async () => Boolean(session)),
      createSession: jest.fn(async () => ({ id: 'created-session' })),
      setSessionLlmModelIdIfNull: jest.fn(async () => undefined),
      setSessionLlmModelId: jest.fn(async () => undefined)
    };
    const tx = {
      message: {
        update: jest.fn(async () => ({})),
        deleteMany: jest.fn(async () => ({ count: 2 })),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 99, ...data }))
      },
      session: {
        update: jest.fn(async () => ({})),
        updateMany: jest.fn(async () => ({ count: 0 }))
      }
    };
    const prisma = {
      message: {
        findFirst: jest.fn(),
        create: jest.fn(async ({ data }: { data: { sessionId: string; role: string; content: string } }) => ({
          id: 1,
          sessionId: data.sessionId,
          role: data.role,
          content: data.content
        })),
        update: tx.message.update,
        deleteMany: tx.message.deleteMany
      },
      userProviderKey: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null)
      },
      $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx))
    };
    const activeStreams = new ActiveStreamRegistry();
    const chat = new ChatService(sessionService as never, prisma as never, http as never, activeStreams);
    return { chat, http, sessionService, prisma, tx, activeStreams };
  };

  const userRow = { id: 12, sessionId: 'session-1', role: 'USER', content: '原问题' };
  const assistantRow = { id: 15, sessionId: 'session-1', role: 'ASSISTANT', content: '原回答' };

  beforeEach(() => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
  });

  it('opens a rewrite stream without inserting a new user message', async () => {
    const { chat, http, prisma, sessionService } = createRewriteChat();
    prisma.message.findFirst.mockResolvedValue(userRow);

    const result = await chat.chatStream(
      'user-1',
      [{ role: 'user', content: '改写后的问题' }],
      'session-1',
      'qwen3.8-flash',
      undefined,
      { editUserMessageId: 12 }
    );

    expect(result.sessionId).toBe('session-1');
    expect(result.modelId).toBe('qwen3.8-flash');
    expect(result.rewrite).toEqual({
      type: 'edit',
      sessionId: 'session-1',
      userMessageId: 12,
      content: '改写后的问题',
      modelId: 'qwen3.8-flash'
    });
    expect(prisma.message.create).not.toHaveBeenCalled();
    expect(sessionService.createSession).not.toHaveBeenCalled();
    expect(sessionService.setSessionLlmModelIdIfNull).not.toHaveBeenCalled();
    expect(http.post).toHaveBeenCalledTimes(1);
  });

  it('prepares assistant regeneration without deleting history before the stream starts', async () => {
    const { chat, prisma, tx } = createRewriteChat();
    prisma.message.findFirst.mockResolvedValue(assistantRow);

    const result = await chat.chatStream(
      'user-1',
      [
        { role: 'user', content: '原问题' },
        { role: 'assistant', content: '原回答' },
        { role: 'user', content: '原问题' }
      ],
      'session-1',
      'qwen3.8-flash',
      undefined,
      { regenerateAssistantMessageId: 15 }
    );

    expect(result.rewrite).toEqual({
      type: 'regenerate',
      sessionId: 'session-1',
      assistantMessageId: 15,
      modelId: 'qwen3.8-flash'
    });
    expect(prisma.message.create).not.toHaveBeenCalled();
    expect(tx.message.deleteMany).not.toHaveBeenCalled();
  });

  it('reuses a saved failed assistant id with session ownership checks, context, and system prompt', async () => {
    const { chat, http, prisma, sessionService, tx } = createRewriteChat();
    const failedAssistant = {
      id: 8,
      sessionId: 'session-1',
      role: 'ASSISTANT',
      content: '',
      reasoning: '失败前的思考'
    };
    prisma.message.findFirst.mockResolvedValue(failedAssistant);
    const messages = [
      { role: 'user', content: '上一问' },
      { role: 'assistant', content: '上一答' },
      { role: 'user', content: '本轮原问' }
    ];

    const result = await chat.chatStream(
      'user-1',
      messages,
      'session-1',
      'qwen3.8-flash',
      undefined,
      { regenerateAssistantMessageId: failedAssistant.id },
      '保留的系统预设'
    );

    expect(sessionService.findSessionForChat).toHaveBeenCalledWith('user-1', 'session-1');
    expect(prisma.message.findFirst).toHaveBeenCalledWith({
      where: { id: failedAssistant.id, sessionId: 'session-1' }
    });
    expect(result.rewrite).toEqual({
      type: 'regenerate',
      sessionId: 'session-1',
      assistantMessageId: failedAssistant.id,
      modelId: 'qwen3.8-flash'
    });
    expect(prisma.message.create).not.toHaveBeenCalled();
    expect(tx.message.deleteMany).not.toHaveBeenCalled();
    expect(http.post.mock.calls[0][1].messages).toEqual([
      { role: 'system', content: '保留的系统预设' },
      { role: 'user', content: '上一问' },
      { role: 'assistant', content: '上一答' },
      { role: 'user', content: '本轮原问' }
    ]);

    await chat.commitRewrite(
      'user-1',
      { type: 'regenerate', sessionId: 'session-1', assistantMessageId: failedAssistant.id },
      '重试后的回答'
    );
    expect(tx.message.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: 'session-1', id: { gte: failedAssistant.id } }
    });
    expect(tx.message.create).toHaveBeenCalledWith({
      data: { sessionId: 'session-1', role: 'ASSISTANT', content: '重试后的回答' }
    });
  });

  it('rejects rewrite when the session does not exist', async () => {
    const { chat, http, prisma } = createRewriteChat(null);
    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '改写' }], 'missing', 'qwen3.8-flash', undefined, {
        editUserMessageId: 12
      })
    ).rejects.toThrow('会话不存在');
    expect(http.post).not.toHaveBeenCalled();
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('rejects setting both rewrite fields, missing sessionId, or the wrong message role', async () => {
    const { chat, prisma } = createRewriteChat();
    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '改写' }], 'session-1', undefined, undefined, {
        editUserMessageId: 12,
        regenerateAssistantMessageId: 15
      })
    ).rejects.toThrow('不能同时编辑用户消息并重新生成助手消息');

    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '改写' }], undefined, undefined, undefined, {
        editUserMessageId: 12
      })
    ).rejects.toThrow('改写已发送消息时必须指定会话');

    prisma.message.findFirst.mockResolvedValue({ ...userRow, role: 'ASSISTANT' });
    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '改写' }], 'session-1', undefined, undefined, {
        editUserMessageId: 12
      })
    ).rejects.toThrow('只能编辑用户消息');

    prisma.message.findFirst.mockResolvedValue(null);
    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '原问题' }], 'session-1', undefined, undefined, {
        regenerateAssistantMessageId: 15
      })
    ).rejects.toThrow('消息不存在');
  });

  it('does not persist a quota notice when opening a rewrite stream fails', async () => {
    const { chat, http, prisma, tx } = createRewriteChat();
    prisma.message.findFirst.mockResolvedValue(userRow);
    http.post.mockReturnValue(
      throwError(() => ({
        message: 'Request failed with status code 403',
        response: {
          status: 403,
          data: { error: { message: 'Free quota exhausted', code: 'Arrearage' } }
        }
      }))
    );

    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '改写后的问题' }], 'session-1', 'qwen3.8-flash', undefined, {
        editUserMessageId: 12
      })
    ).rejects.toMatchObject({ sessionId: 'session-1' });

    expect(prisma.message.create).not.toHaveBeenCalled();
    expect(tx.message.update).not.toHaveBeenCalled();
    expect(tx.message.deleteMany).not.toHaveBeenCalled();
  });

  it('commits an edit by updating the user message, deleting later rows, and saving the new assistant', async () => {
    const { chat, tx, sessionService } = createRewriteChat();
    await chat.commitRewrite(
      'user-1',
      { type: 'edit', sessionId: 'session-1', userMessageId: 12, content: '改写后的问题' },
      '新的回答'
    );

    expect(sessionService.existSession).toHaveBeenCalledWith('session-1', 'user-1');
    expect(tx.message.update).toHaveBeenCalledWith({
      where: { id: 12 },
      data: { content: '改写后的问题' }
    });
    expect(tx.message.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: 'session-1', id: { gt: 12 } }
    });
    expect(tx.message.create).toHaveBeenCalledWith({
      data: { sessionId: 'session-1', role: 'ASSISTANT', content: '新的回答' }
    });
  });

  it('commits a regeneration by deleting the target assistant and later messages in the same session', async () => {
    const { chat, tx } = createRewriteChat();
    await chat.commitRewrite(
      'user-1',
      { type: 'regenerate', sessionId: 'session-1', assistantMessageId: 15 },
      '新的回答',
      '思考'
    );

    expect(tx.message.update).not.toHaveBeenCalled();
    expect(tx.message.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: 'session-1', id: { gte: 15 } }
    });
    expect(tx.message.create).toHaveBeenCalledWith({
      data: { sessionId: 'session-1', role: 'ASSISTANT', content: '新的回答', reasoning: '思考' }
    });
  });

  it('allows a model switch during rewrite and commits it to the session atomically', async () => {
    const { chat, http, prisma, tx, sessionService } = createRewriteChat({ llmModelId: 'qwen3.7-plus' });
    prisma.message.findFirst.mockResolvedValue(userRow);

    const result = await chat.chatStream(
      'user-1',
      [{ role: 'user', content: '改写后的问题' }],
      'session-1',
      'qwen3.8-flash',
      undefined,
      { editUserMessageId: 12 }
    );

    expect(http.post.mock.calls[0][1]).toMatchObject({ model: 'qwen3.8-flash' });
    expect(result.modelId).toBe('qwen3.8-flash');
    expect(result.rewrite).toEqual({
      type: 'edit',
      sessionId: 'session-1',
      userMessageId: 12,
      content: '改写后的问题',
      modelId: 'qwen3.8-flash'
    });
    expect(sessionService.setSessionLlmModelId).not.toHaveBeenCalled();
    expect(tx.session.update).not.toHaveBeenCalled();

    await chat.commitRewrite('user-1', result.rewrite!, '新的回答', '思考');
    expect(tx.message.create).toHaveBeenCalledWith({
      data: {
        sessionId: 'session-1',
        role: 'ASSISTANT',
        content: '新的回答',
        reasoning: '思考',
        modelId: 'qwen3.8-flash'
      }
    });
    expect(tx.session.update).toHaveBeenCalledWith({
      where: { id: 'session-1' },
      data: { llmModelId: 'qwen3.8-flash' }
    });
  });

  it('rejects a rewrite switch to an unavailable model without writing history or session', async () => {
    const { chat, http, prisma, tx, sessionService } = createRewriteChat({ llmModelId: 'qwen3.7-plus' });
    prisma.message.findFirst.mockResolvedValue(userRow);

    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '改写' }], 'session-1', 'deepseek-v4-pro', undefined, {
        editUserMessageId: 12
      })
    ).rejects.toThrow('未配置 DeepSeek API Key');

    expect(http.post).not.toHaveBeenCalled();
    expect(sessionService.setSessionLlmModelId).not.toHaveBeenCalled();
    expect(tx.message.update).not.toHaveBeenCalled();
    expect(tx.session.update).not.toHaveBeenCalled();
  });

  it('rejects a concurrent rewrite stream for the same session', async () => {
    const { chat, prisma, activeStreams } = createRewriteChat();
    prisma.message.findFirst.mockResolvedValue(userRow);
    activeStreams.set('session-1', { userId: 'user-1', cancel: jest.fn(async () => undefined) });

    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '改写' }], 'session-1', 'qwen3.8-flash', undefined, {
        editUserMessageId: 12
      })
    ).rejects.toThrow('当前会话正在生成回复');
  });

  it('registers a placeholder while the async stream open is pending, rejects concurrent chatStream/updateModel, and releases on failure', async () => {
    const { chat, http, prisma, activeStreams } = createRewriteChat();
    const pending = new Subject<{ data: { on: () => void } }>();
    http.post.mockReturnValue(pending.asObservable());
    const flush = () => new Promise((resolve) => setImmediate(resolve));

    const first = chat.chatStream('user-1', [{ role: 'user', content: '继续' }], 'session-1', 'qwen3.8-flash');
    first.catch(() => undefined);
    await flush();

    expect(activeStreams.has('session-1')).toBe(true);
    expect(activeStreams.get('session-1')?.userId).toBe('user-1');

    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '并发普通' }], 'session-1', 'qwen3.8-flash')
    ).rejects.toThrow('当前会话正在生成回复');

    prisma.message.findFirst.mockResolvedValue(userRow);
    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '并发改写' }], 'session-1', 'qwen3.8-flash', undefined, {
        regenerateAssistantMessageId: 15
      })
    ).rejects.toThrow('当前会话正在生成回复');

    const sessionUpdate = new SessionService(
      {
        session: { findUnique: jest.fn(async () => ({ id: 'session-1', userId: 'user-1' })) },
        userProviderKey: { findMany: jest.fn().mockResolvedValue([]) }
      } as never,
      activeStreams
    );
    await expect(sessionUpdate.updateModel('session-1', 'user-1', 'qwen3.8-flash')).rejects.toThrow(
      '当前会话正在生成回复'
    );

    pending.error(new Error('upstream failed'));
    await expect(first).rejects.toThrow('upstream failed');
    expect(activeStreams.has('session-1')).toBe(false);
  });
});

describe('ChatDto modelId 长度校验', () => {
  const validateDto = (modelId: string) =>
    validate(
      plainToInstance(ChatDto, {
        messages: [{ role: 'user', content: '你好' }],
        modelId
      })
    );

  it('accepts a 64-character modelId and rejects a 65-character one', async () => {
    expect(await validateDto('a'.repeat(64))).toHaveLength(0);
    const errors = await validateDto('a'.repeat(65));
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('modelId');
    expect(Object.values(errors[0].constraints ?? {})).toContain('模型 ID 不能超过 64 个字符');
  });
});

describe('chat user provider keys', () => {
  const saved = snapshotEnv();
  const savedJwt = process.env.JWT_SECRET;
  const savedUserSecret = process.env.USER_API_KEY_SECRET;

  afterEach(() => {
    restoreEnv(saved);
    if (savedJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = savedJwt;
    if (savedUserSecret === undefined) delete process.env.USER_API_KEY_SECRET;
    else process.env.USER_API_KEY_SECRET = savedUserSecret;
  });

  const createChat = () => {
    const http = { post: jest.fn(() => of({ data: { on() {} } })) };
    const sessionService = {
      findSessionForChat: jest.fn(async () => ({ llmModelId: null })),
      existSession: jest.fn(async () => false),
      createSession: jest.fn(async () => ({ id: 'created-session' })),
      setSessionLlmModelIdIfNull: jest.fn(async () => undefined)
    };
    let nextMessageId = 100;
    const prisma = {
      message: {
        create: jest.fn(async ({ data }: { data: { sessionId: string; role: string; content: string } }) => ({
          id: (nextMessageId += 1),
          sessionId: data.sessionId || 'created-session',
          role: data.role,
          content: data.content
        }))
      },
      userProviderKey: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null)
      }
    };
    const activeStreams = new ActiveStreamRegistry();
    const chat = new ChatService(sessionService as never, prisma as never, http as never, activeStreams);
    return { chat, http, prisma, activeStreams };
  };

  it('prefers a configured user key and falls back to the platform key after it is cleared', async () => {
    clearLlmEnv();
    process.env.JWT_SECRET = 'test-jwt-secret';
    process.env.DASHSCOPE_API_KEY = 'platform-dashscope-key';
    const { chat, http, prisma } = createChat();
    prisma.userProviderKey.findUnique.mockResolvedValue({ secret: encryptSecret('user-dashscope-key') });

    const first = await chat.chatStream('user-1', [{ role: 'user', content: '你好' }], undefined, 'qwen3.8-flash');
    expect(first.keySource).toBe('user');
    expect(http.post.mock.calls[0][2].headers.Authorization).toBe('Bearer user-dashscope-key');
    expect(JSON.stringify(http.post.mock.calls[0][1])).not.toContain('user-dashscope-key');

    prisma.userProviderKey.findUnique.mockResolvedValue(null);
    http.post.mockClear();
    const second = await chat.chatStream('user-1', [{ role: 'user', content: '再问' }], undefined, 'qwen3.8-flash');
    expect(second.keySource).toBe('platform');
    expect(http.post.mock.calls[0][2].headers.Authorization).toBe('Bearer platform-dashscope-key');
  });

  it('makes a provider selectable for a user who has their own key even if the platform key is missing', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, prisma } = createChat();
    expect(chat.listSelectableModels().find((item) => item.id === 'deepseek-flash')?.available).toBe(false);

    prisma.userProviderKey.findMany.mockResolvedValue([{ provider: 'openai_compatible' }]);
    const models = await chat.listSelectableModelsForUser('user-1');
    expect(models.find((item) => item.id === 'deepseek-flash')?.available).toBe(true);
    expect(models.find((item) => item.id === 'qwen3.8-flash')?.available).toBe(true);
  });

  it('saves a distinguished quota tip for a user key and does not persist key material', async () => {
    clearLlmEnv();
    process.env.JWT_SECRET = 'test-jwt-secret';
    process.env.DASHSCOPE_API_KEY = 'platform-dashscope-key';
    const { chat, http, prisma } = createChat();
    prisma.userProviderKey.findUnique.mockResolvedValue({ secret: encryptSecret('user-dashscope-key') });
    http.post.mockReturnValue(
      throwError(() => ({
        message: 'Request failed with status code 403',
        response: {
          status: 403,
          data: { error: { message: 'Free quota exhausted', code: 'Arrearage' } }
        }
      }))
    );

    await expect(
      chat.chatStream('user-1', [{ role: 'user', content: '你好' }], undefined, 'qwen3.8-flash')
    ).rejects.toMatchObject({
      sessionId: 'created-session',
      keySource: 'user',
      userMessageId: 101,
      assistantMessageId: 102
    });

    const contents = prisma.message.create.mock.calls.map(
      (call: [{ data: { role: string; content: string } }]) => call[0].data
    );
    expect(contents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'USER', content: '你好' }),
        expect.objectContaining({ role: 'ASSISTANT', content: quotaExhaustedMessage('user') })
      ])
    );
    expect(JSON.stringify(contents)).not.toContain('user-dashscope-key');
    expect(quotaExhaustedMessage('user')).toContain(QUOTA_EXHAUSTED_MESSAGE);
  });

  it('attaches the persisted user message id but no assistant id when opening a 429 stream fails', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'platform-dashscope-key';
    const { chat, http, prisma } = createChat();
    http.post.mockReturnValue(
      throwError(() => ({
        message: 'Request failed with status code 429',
        response: { status: 429, data: { error: { message: 'Too Many Requests' } } }
      }))
    );

    const error = await chat
      .chatStream('user-1', [{ role: 'user', content: '你好' }], 'session-1', 'qwen3.8-flash')
      .catch((err: unknown) => err);

    expect(error).toMatchObject({ sessionId: 'created-session', userMessageId: 101 });
    expect((error as { assistantMessageId?: number }).assistantMessageId).toBeUndefined();
    const roles = prisma.message.create.mock.calls.map((call: [{ data: { role: string } }]) => call[0].data.role);
    expect(roles).toEqual(['USER']);
  });
});

describe('context summary assembly, compress and usage persistence', () => {
  const saved = snapshotEnv();
  afterEach(() => {
    restoreEnv(saved);
  });

  const userRow = { id: 12, sessionId: 'session-1', role: 'USER', content: '原问题' };
  const assistantRow = { id: 15, sessionId: 'session-1', role: 'ASSISTANT', content: '原回答' };

  const buildChat = (options: {
    binding: Record<string, unknown> | null;
    historyRows?: unknown[];
    rewriteTarget?: unknown;
    promptRow?: unknown;
    httpPost?: jest.Mock;
  }) => {
    const http = { post: options.httpPost ?? jest.fn(() => of({ data: { on() {} } })) };
    const sessionService = {
      findSessionForChat: jest.fn(async () => options.binding),
      existSession: jest.fn(async () => Boolean(options.binding)),
      createSession: jest.fn(async () => ({ id: 'created-session' })),
      setSessionLlmModelIdIfNull: jest.fn(async () => undefined),
      setSessionLlmModelId: jest.fn(async () => undefined),
      updateSystemPrompt: jest.fn(async () => undefined)
    };
    const messageCreate = jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 101, ...data }));
    const messageFindMany = jest.fn(async (_args?: unknown) => options.historyRows ?? []);
    const messageFindFirst = jest.fn(async ({ where }: { where?: { id?: unknown } }) => {
      if (where && where.id && typeof where.id === 'object') return options.promptRow ?? null;
      return options.rewriteTarget ?? null;
    });
    const sessionUpdate = jest.fn(async ({ data }: { data: Record<string, unknown> }) => data);
    const tx = {
      message: {
        update: jest.fn(async () => ({})),
        deleteMany: jest.fn(async () => ({ count: 1 })),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 102, ...data }))
      },
      session: {
        update: jest.fn(async () => ({})),
        updateMany: jest.fn(async () => ({ count: 0 }))
      }
    };
    const prisma = {
      message: { create: messageCreate, findMany: messageFindMany, findFirst: messageFindFirst },
      session: { update: sessionUpdate },
      userProviderKey: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx))
    };
    const activeStreams = new ActiveStreamRegistry();
    const chat = new ChatService(sessionService as never, prisma as never, http as never, activeStreams);
    return {
      chat,
      http,
      prisma,
      sessionService,
      tx,
      sessionUpdate,
      messageCreate,
      messageFindMany,
      messageFindFirst,
      activeStreams
    };
  };

  const sixMessages = () =>
    Array.from({ length: 6 }, (_, index) => ({
      id: index + 1,
      role: index % 2 === 0 ? 'USER' : 'ASSISTANT',
      content:
        index === 1
          ? '<<<FILE name="a.log" size="5" lines="1">>>\nsecret line\n<<<END FILE>>> 消息2'
          : `消息${index + 1}`
    }));

  it('assembles summary context authoritatively from DB messages after the anchor', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, http, messageFindMany, messageCreate } = buildChat({
      binding: {
        llmModelId: 'qwen3.8-flash',
        systemPrompt: '系统预设',
        contextSummary: '早期摘要',
        summaryUpToMessageId: 10
      },
      historyRows: [
        { role: 'USER', content: '锚点后用户' },
        { role: 'ASSISTANT', content: '锚点后回答' }
      ]
    });

    await chat.chatStream(
      'user-1',
      [
        { role: 'user', content: '锚点前旧问题' },
        { role: 'assistant', content: '锚点前旧回答' },
        { role: 'user', content: '本轮新问题' }
      ],
      'session-1',
      undefined,
      'markdown'
    );

    expect(messageFindMany).toHaveBeenCalledWith({
      where: { sessionId: 'session-1', id: { gt: 10 } },
      orderBy: { id: 'asc' },
      select: { role: true, content: true }
    });
    const sent = http.post.mock.calls[0][1].messages;
    expect(sent).toEqual([
      { role: 'system', content: expect.stringContaining('Markdown') },
      { role: 'system', content: '系统预设' },
      { role: 'system', content: buildContextSummarySystemMessage('早期摘要') },
      { role: 'user', content: '锚点后用户' },
      { role: 'assistant', content: '锚点后回答' },
      { role: 'user', content: '本轮新问题' }
    ]);
    expect(JSON.stringify(sent)).not.toContain('锚点前旧问题');
    expect(JSON.stringify(sent)).not.toContain('锚点前旧回答');
    expect(messageCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ role: 'USER', content: '本轮新问题' })
    });
  });

  it('skips the old summary and clears it atomically when rewriting at or before the summary anchor', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, http, tx, messageFindMany, sessionService } = buildChat({
      binding: {
        llmModelId: 'qwen3.8-flash',
        systemPrompt: null,
        contextSummary: '旧摘要内容',
        summaryUpToMessageId: 20
      },
      rewriteTarget: userRow
    });

    const result = await chat.chatStream(
      'user-1',
      [{ role: 'user', content: '改写后的问题' }],
      'session-1',
      'qwen3.8-flash',
      undefined,
      { editUserMessageId: 12 }
    );

    expect(messageFindMany).not.toHaveBeenCalled();
    const sent = http.post.mock.calls[0][1].messages;
    expect(sent).toEqual([{ role: 'user', content: '改写后的问题' }]);
    expect(JSON.stringify(sent)).not.toContain('旧摘要内容');
    expect(sessionService.setSessionLlmModelId).not.toHaveBeenCalled();

    await chat.commitRewrite('user-1', result.rewrite!, '新的回答', '', { promptTokens: 5, completionTokens: 7 });
    expect(tx.message.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        sessionId: 'session-1',
        role: 'ASSISTANT',
        content: '新的回答',
        modelId: 'qwen3.8-flash',
        promptTokens: 5,
        completionTokens: 7
      })
    });
    expect(tx.session.updateMany).toHaveBeenCalledWith({
      where: { id: 'session-1', summaryUpToMessageId: { gte: 12 } },
      data: { contextSummary: null, summaryUpToMessageId: null }
    });
  });

  it('keeps the old summary when a rewrite transaction fails before clearing', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, tx } = buildChat({
      binding: {
        llmModelId: 'qwen3.8-flash',
        systemPrompt: null,
        contextSummary: '旧摘要内容',
        summaryUpToMessageId: 20
      },
      rewriteTarget: userRow
    });
    tx.message.create.mockRejectedValueOnce(new Error('transaction failed'));

    await expect(
      chat.commitRewrite(
        'user-1',
        { type: 'edit', sessionId: 'session-1', userMessageId: 12, content: '改写后的问题', modelId: 'qwen3.8-flash' },
        '新的回答'
      )
    ).rejects.toThrow('transaction failed');
    expect(tx.session.updateMany).not.toHaveBeenCalled();
  });

  it('injects the summary for an edit after the anchor and excludes the rewritten message from DB history', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, http, messageFindMany } = buildChat({
      binding: {
        llmModelId: 'qwen3.8-flash',
        systemPrompt: null,
        contextSummary: '摘要X',
        summaryUpToMessageId: 10
      },
      rewriteTarget: userRow,
      historyRows: [{ role: 'ASSISTANT', content: '锚点后旧回答' }]
    });

    await chat.chatStream(
      'user-1',
      [
        { role: 'user', content: '锚点前旧问题' },
        { role: 'assistant', content: '锚点前旧回答' },
        { role: 'user', content: '改写后的问题' }
      ],
      'session-1',
      'qwen3.8-flash',
      undefined,
      { editUserMessageId: 12 }
    );

    expect(messageFindMany).toHaveBeenCalledWith({
      where: { sessionId: 'session-1', id: { gt: 10, lt: 12 } },
      orderBy: { id: 'asc' },
      select: { role: true, content: true }
    });
    const sent = http.post.mock.calls[0][1].messages;
    expect(sent).toEqual([
      { role: 'system', content: buildContextSummarySystemMessage('摘要X') },
      { role: 'assistant', content: '锚点后旧回答' },
      { role: 'user', content: '改写后的问题' }
    ]);
    expect(JSON.stringify(sent)).not.toContain('锚点前旧问题');
  });

  it('injects the summary for a regeneration after the anchor using the prompt row as the upper bound', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, http, messageFindMany, messageFindFirst } = buildChat({
      binding: {
        llmModelId: 'qwen3.8-flash',
        systemPrompt: null,
        contextSummary: '摘要Y',
        summaryUpToMessageId: 10
      },
      rewriteTarget: assistantRow,
      promptRow: { id: 12 },
      historyRows: [{ role: 'ASSISTANT', content: '锚点后回答' }]
    });

    await chat.chatStream('user-1', [{ role: 'user', content: '原问题' }], 'session-1', 'qwen3.8-flash', undefined, {
      regenerateAssistantMessageId: 15
    });

    expect(messageFindMany).toHaveBeenCalledWith({
      where: { sessionId: 'session-1', id: { gt: 10, lt: 12 } },
      orderBy: { id: 'asc' },
      select: { role: true, content: true }
    });
    expect(messageFindFirst).toHaveBeenCalledWith({
      where: { sessionId: 'session-1', id: { lt: 15 }, role: 'USER' },
      orderBy: { id: 'desc' },
      select: { id: true }
    });
    expect(http.post.mock.calls[0][1].messages).toEqual([
      { role: 'system', content: buildContextSummarySystemMessage('摘要Y') },
      { role: 'assistant', content: '锚点后回答' },
      { role: 'user', content: '原问题' }
    ]);
  });

  it('resends the current user prompt with the summary when regenerating an assistant whose prompt is at or before the anchor', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, http, messageFindMany } = buildChat({
      binding: {
        llmModelId: 'qwen3.8-flash',
        systemPrompt: null,
        contextSummary: '摘要Z',
        summaryUpToMessageId: 12
      },
      rewriteTarget: assistantRow,
      promptRow: { id: 12 },
      historyRows: []
    });

    await chat.chatStream('user-1', [{ role: 'user', content: '原问题' }], 'session-1', 'qwen3.8-flash', undefined, {
      regenerateAssistantMessageId: 15
    });

    expect(messageFindMany).toHaveBeenCalledWith({
      where: { sessionId: 'session-1', id: { gt: 12, lt: 12 } },
      orderBy: { id: 'asc' },
      select: { role: true, content: true }
    });
    expect(http.post.mock.calls[0][1].messages).toEqual([
      { role: 'system', content: buildContextSummarySystemMessage('摘要Z') },
      { role: 'user', content: '原问题' }
    ]);
  });

  it('disables stream_options immediately when LLM_INCLUDE_USAGE=false', () => {
    clearLlmEnv();
    const messages = [{ role: 'user', content: '你好' }];
    expect(buildProviderChatBody('dashscope', 'qwen3.7-plus', messages).stream_options).toEqual({
      include_usage: true
    });

    process.env.LLM_INCLUDE_USAGE = 'false';
    expect(buildProviderChatBody('dashscope', 'qwen3.7-plus', messages)).not.toHaveProperty('stream_options');

    process.env.LLM_INCLUDE_USAGE = 'true';
    expect(buildProviderChatBody('dashscope', 'qwen3.7-plus', messages).stream_options).toEqual({
      include_usage: true
    });
  });

  it('recognizes only HTTP 400 bodies mentioning stream_options or include_usage', () => {
    expect(
      isStreamOptionsUnsupportedError({
        upstreamStatus: 400,
        upstreamBody: '{"error":{"message":"Unsupported parameter: stream_options"}}'
      })
    ).toBe(true);
    expect(
      isStreamOptionsUnsupportedError({
        response: { status: 400, data: { error: { message: 'include_usage is not supported' } } }
      })
    ).toBe(true);
    expect(
      isStreamOptionsUnsupportedError({
        upstreamStatus: 400,
        upstreamBody: '{"error":{"message":"invalid model"}}'
      })
    ).toBe(false);
    expect(isStreamOptionsUnsupportedError({ upstreamStatus: 500, upstreamBody: 'stream_options crashed' })).toBe(
      false
    );
    expect(isStreamOptionsUnsupportedError(null)).toBe(false);
  });

  it('retries once without stream_options when upstream rejects it with HTTP 400', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const httpPost = jest
      .fn()
      .mockReturnValueOnce(
        throwError(() => ({
          message: 'Request failed with status code 400',
          response: { status: 400, data: { error: { message: 'Unsupported parameter: stream_options' } } }
        }))
      )
      .mockReturnValueOnce(of({ data: { on() {} } }));
    const { chat } = buildChat({ binding: null, httpPost });

    const result = await chat.chatStream('user-1', [{ role: 'user', content: '你好' }], undefined, 'qwen3.8-flash');

    expect(result.provider).toBe('dashscope');
    expect(httpPost).toHaveBeenCalledTimes(2);
    expect(httpPost.mock.calls[0][1]).toHaveProperty('stream_options', { include_usage: true });
    expect(httpPost.mock.calls[1][1]).not.toHaveProperty('stream_options');
    expect(httpPost.mock.calls[1][1]).toMatchObject({ model: 'qwen3.8-flash', stream: true });
  });

  it('does not retry on unrelated HTTP 400 or when include_usage is disabled', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const unrelated = jest.fn(() =>
      throwError(() => ({
        message: 'Request failed with status code 400',
        response: { status: 400, data: { error: { message: 'invalid request' } } }
      }))
    );
    const first = buildChat({ binding: null, httpPost: unrelated });
    await expect(
      first.chat.chatStream('user-1', [{ role: 'user', content: '你好' }], undefined, 'qwen3.8-flash')
    ).rejects.toMatchObject({ upstreamStatus: 400 });
    expect(unrelated).toHaveBeenCalledTimes(1);

    process.env.LLM_INCLUDE_USAGE = 'false';
    const disabled = jest.fn(() =>
      throwError(() => ({
        message: 'Request failed with status code 400',
        response: { status: 400, data: { error: { message: 'stream_options unknown' } } }
      }))
    );
    const second = buildChat({ binding: null, httpPost: disabled });
    await expect(
      second.chat.chatStream('user-1', [{ role: 'user', content: '你好' }], undefined, 'qwen3.8-flash')
    ).rejects.toMatchObject({ upstreamStatus: 400 });
    expect(disabled).toHaveBeenCalledTimes(1);
    expect(disabled.mock.calls[0][1]).not.toHaveProperty('stream_options');
  });

  it('persists promptTokens and completionTokens on assistant messages and keeps them absent without usage', async () => {
    clearLlmEnv();
    const { chat, messageCreate } = buildChat({ binding: { llmModelId: 'qwen3.8-flash' } });

    await chat.saveAssistantMsg('user-1', 'session-1', '答案', '思考', 'qwen3.7-plus', {
      promptTokens: 12,
      completionTokens: 34
    });
    expect(messageCreate).toHaveBeenLastCalledWith({
      data: {
        sessionId: 'session-1',
        role: 'ASSISTANT',
        content: '答案',
        reasoning: '思考',
        modelId: 'qwen3.7-plus',
        promptTokens: 12,
        completionTokens: 34
      }
    });

    await chat.saveAssistantMsg('user-1', 'session-1', '答案', '', 'qwen3.7-plus', null);
    expect(messageCreate.mock.calls[1][0].data).not.toHaveProperty('promptTokens');
    expect(messageCreate.mock.calls[1][0].data).not.toHaveProperty('completionTokens');
  });

  it('compresses the early messages once, strips file blocks, and stores the summary', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const httpPost = jest.fn(() =>
      of({ data: { choices: [{ message: { content: '  新的摘要  ', reasoning_content: '不应采用' } }] } })
    );
    const { chat, http, messageFindMany, sessionUpdate } = buildChat({
      binding: {
        llmModelId: 'qwen3.8-flash',
        systemPrompt: null,
        contextSummary: null,
        summaryUpToMessageId: null
      },
      historyRows: sixMessages(),
      httpPost
    });

    const result = await chat.compressSessionSummary('user-1', 'session-1');

    expect(messageFindMany).toHaveBeenCalledWith({
      where: { sessionId: 'session-1' },
      orderBy: { id: 'asc' },
      select: { id: true, role: true, content: true }
    });
    expect(http.post).toHaveBeenCalledWith(
      'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
      expect.objectContaining({
        model: 'qwen3.8-flash',
        stream: false,
        max_tokens: 4096,
        temperature: 0.7,
        enable_thinking: false
      }),
      expect.objectContaining({
        timeout: 60000,
        headers: expect.objectContaining({ Authorization: 'Bearer dashscope-key' })
      })
    );
    const body = http.post.mock.calls[0][1];
    expect(body).not.toHaveProperty('stream_options');
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0].role).toBe('system');
    const transcript = body.messages[1].content as string;
    expect(transcript).toContain('[文件：a.log]');
    expect(transcript).not.toContain('secret line');
    expect(transcript).toContain('消息1');
    expect(transcript).toContain('消息2');
    expect(transcript).not.toContain('消息3');
    expect(transcript).not.toContain('不应采用');

    expect(sessionUpdate).toHaveBeenCalledWith({
      where: { id: 'session-1' },
      data: { contextSummary: '新的摘要', summaryUpToMessageId: 2 },
      select: { contextSummary: true, summaryUpToMessageId: true }
    });
    expect(result).toEqual({ contextSummary: '新的摘要', summaryUpToMessageId: 2 });
  });

  it('runs incremental compression with the old summary and only messages after the old anchor', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const rows = Array.from({ length: 8 }, (_, index) => ({
      id: index + 1,
      role: index % 2 === 0 ? 'USER' : 'ASSISTANT',
      content: `消息${index + 1}`
    }));
    const httpPost = jest.fn(() => of({ data: { choices: [{ message: { content: '合并后的摘要' } }] } }));
    const { chat, http, sessionUpdate } = buildChat({
      binding: {
        llmModelId: 'qwen3.8-flash',
        systemPrompt: null,
        contextSummary: '旧摘要内容',
        summaryUpToMessageId: 2
      },
      historyRows: rows,
      httpPost
    });

    await chat.compressSessionSummary('user-1', 'session-1');

    const transcript = http.post.mock.calls[0][1].messages[1].content as string;
    expect(transcript).toContain('已有早期对话摘要：\n旧摘要内容');
    expect(transcript).toContain('消息3');
    expect(transcript).toContain('消息4');
    expect(transcript).not.toContain('消息1');
    expect(transcript).not.toContain('消息2');
    expect(transcript).not.toContain('消息5');
    expect(transcript).not.toContain('消息8');
    expect(sessionUpdate).toHaveBeenCalledWith({
      where: { id: 'session-1' },
      data: { contextSummary: '合并后的摘要', summaryUpToMessageId: 4 },
      select: { contextSummary: true, summaryUpToMessageId: true }
    });
  });

  it('rejects compression when there are fewer than 6 messages or the anchor would not advance', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const httpPost = jest.fn();

    const shortChat = buildChat({
      binding: { llmModelId: 'qwen3.8-flash', contextSummary: null, summaryUpToMessageId: null },
      historyRows: sixMessages().slice(1),
      httpPost
    });
    await expect(shortChat.chat.compressSessionSummary('user-1', 'session-1')).rejects.toBeInstanceOf(
      BadRequestException
    );
    expect(httpPost).not.toHaveBeenCalled();

    const upToDate = buildChat({
      binding: { llmModelId: 'qwen3.8-flash', contextSummary: '旧摘要', summaryUpToMessageId: 2 },
      historyRows: sixMessages(),
      httpPost
    });
    await expect(upToDate.chat.compressSessionSummary('user-1', 'session-1')).rejects.toBeInstanceOf(
      BadRequestException
    );
    expect(upToDate.sessionUpdate).not.toHaveBeenCalled();
    expect(httpPost).not.toHaveBeenCalled();
  });

  it('does not overwrite the old summary when compression fails', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const quotaFailure = jest.fn(() =>
      throwError(() => ({
        message: 'Request failed with status code 403',
        response: { status: 403, data: { error: { message: 'Free quota exhausted', code: 'Arrearage' } } }
      }))
    );
    const failed = buildChat({
      binding: { llmModelId: 'qwen3.8-flash', contextSummary: '旧摘要', summaryUpToMessageId: null },
      historyRows: sixMessages(),
      httpPost: quotaFailure
    });

    const error = await failed.chat.compressSessionSummary('user-1', 'session-1').catch((err: unknown) => err);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(500);
    expect((error as HttpException).getResponse()).toBe(quotaExhaustedMessage('platform'));
    expect(failed.sessionUpdate).not.toHaveBeenCalled();

    const emptyFailure = buildChat({
      binding: { llmModelId: 'qwen3.8-flash', contextSummary: '旧摘要', summaryUpToMessageId: null },
      historyRows: sixMessages(),
      httpPost: jest.fn(() => of({ data: { choices: [{ message: { content: '   ', reasoning_content: '思考' } }] } }))
    });
    await expect(emptyFailure.chat.compressSessionSummary('user-1', 'session-1')).rejects.toBeInstanceOf(
      BadGatewayException
    );
    expect(emptyFailure.sessionUpdate).not.toHaveBeenCalled();
  });

  it('truncates the stored summary to 4000 characters', async () => {
    clearLlmEnv();
    process.env.DASHSCOPE_API_KEY = 'dashscope-key';
    const { chat, sessionUpdate } = buildChat({
      binding: { llmModelId: 'qwen3.8-flash', contextSummary: null, summaryUpToMessageId: null },
      historyRows: sixMessages(),
      httpPost: jest.fn(() => of({ data: { choices: [{ message: { content: '摘'.repeat(5000) } }] } }))
    });

    await chat.compressSessionSummary('user-1', 'session-1');

    const data = sessionUpdate.mock.calls[0][0].data as { contextSummary: string };
    expect(data.contextSummary).toHaveLength(4000);
  });

  it('rejects compression without an API key before calling upstream', async () => {
    clearLlmEnv();
    const httpPost = jest.fn();
    const { chat, sessionUpdate } = buildChat({
      binding: { llmModelId: 'qwen3.8-flash', contextSummary: null, summaryUpToMessageId: null },
      historyRows: sixMessages(),
      httpPost
    });

    await expect(chat.compressSessionSummary('user-1', 'session-1')).rejects.toThrow('未配置通义 DashScope API Key');
    expect(httpPost).not.toHaveBeenCalled();
    expect(sessionUpdate).not.toHaveBeenCalled();
  });
});

describe('compress provider body', () => {
  const saved = snapshotEnv();
  afterEach(() => restoreEnv(saved));

  it('disables optional thinking and caps max_tokens at 4096 for every model', () => {
    clearLlmEnv();
    const messages = [{ role: 'user', content: '请压缩' }];

    expect(buildCompressProviderBody('dashscope', 'qwen3.8-flash', messages, 'optional')).toEqual({
      model: 'qwen3.8-flash',
      messages,
      stream: false,
      max_tokens: 4096,
      temperature: 0.7,
      enable_thinking: false
    });
    expect(buildCompressProviderBody('dashscope', 'qwen-max', messages, 'unsupported')).toEqual({
      model: 'qwen-max',
      messages,
      stream: false,
      max_tokens: 4096,
      temperature: 0.7
    });
    expect(buildCompressProviderBody('openai_compatible', 'deepseek-flash', messages, 'optional')).toEqual({
      model: 'deepseek-flash',
      messages,
      stream: false,
      max_tokens: 4096,
      thinking: { type: 'disabled' }
    });
    expect(buildCompressProviderBody('dashscope', 'qwq-plus', messages, 'always')).toEqual({
      model: 'qwq-plus',
      messages,
      stream: false,
      max_tokens: 4096,
      temperature: 0.7
    });

    process.env.LLM_MAX_TOKENS = '10000';
    expect(buildCompressProviderBody('dashscope', 'qwen3.8-flash', messages, 'optional').max_tokens).toBe(4096);
    process.env.LLM_MAX_TOKENS = '2000';
    expect(buildCompressProviderBody('dashscope', 'qwen3.8-flash', messages, 'optional').max_tokens).toBe(2000);
  });
});
