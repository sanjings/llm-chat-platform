import { EventEmitter } from 'node:events';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { ChatController } from './chat.controller';
import { StandardResponse } from 'src/common/response/standard.response';
import { ActiveStreamRegistry } from '../utils/active-stream-registry';
import { QUOTA_EXHAUSTED_CODE, QUOTA_EXHAUSTED_MESSAGE } from '../utils/quota-exhausted';

class FakeResponse extends EventEmitter {
  headersSent = false;
  writableEnded = false;
  headers: Record<string, string | number> = {};
  chunks: string[] = [];
  jsonBody: unknown = null;

  setHeader(name: string, value: string | number) {
    this.headers[name] = value;
  }

  write(chunk: Buffer | string) {
    this.headersSent = true;
    this.chunks.push(chunk.toString());
    return true;
  }

  end() {
    this.writableEnded = true;
  }

  json(body: unknown) {
    this.headersSent = true;
    this.jsonBody = body;
    this.writableEnded = true;
  }

  get text() {
    return this.chunks.join('');
  }
}

type FakeStream = EventEmitter & { destroy: jest.Mock };

const tick = () => new Promise((resolve) => setImmediate(resolve));

const modelChunk = (content: string) =>
  Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);

const ACTIVE_MODEL_ID = 'qwen3.7-plus';

const emptyDeltaChunk = () => Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: {} }] })}\n\n`);

const reasoningChunk = (text: string) =>
  Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: text } }] })}\n\n`);

const upstreamErrorChunk = (error: unknown) => Buffer.from(`data: ${JSON.stringify({ error })}\n\n`);

const parseErrorEvents = (text: string) =>
  text
    .split('\n\n')
    .filter((block) => block.includes('event: error'))
    .map((block) => {
      const dataLine = block.split('\n').find((line) => line.startsWith('data:'));
      return JSON.parse(dataLine?.replace(/^data:\s*/, '') || '{}') as Record<string, unknown>;
    });

const setup = (
  saveAssistantMsg?: jest.Mock,
  options?: {
    rewrite?: {
      type: 'edit' | 'regenerate';
      sessionId: string;
      userMessageId?: number;
      assistantMessageId?: number;
      content?: string;
    };
  }
) => {
  const save = saveAssistantMsg ?? jest.fn().mockResolvedValue(undefined);
  const stream = new EventEmitter() as FakeStream;
  stream.destroy = jest.fn();
  const commitRewrite = jest.fn().mockResolvedValue(undefined);
  const chatService = {
    chatStream: jest.fn().mockResolvedValue({
      stream,
      sessionId: 'session-1',
      provider: 'openai_compatible',
      modelId: ACTIVE_MODEL_ID,
      ...(options?.rewrite ? { rewrite: options.rewrite } : {})
    }),
    saveAssistantMsg: save,
    commitRewrite,
    findCompressBinding: jest.fn().mockResolvedValue({
      llmModelId: ACTIVE_MODEL_ID,
      systemPrompt: null,
      contextSummary: null,
      summaryUpToMessageId: null
    }),
    compressSessionSummary: jest.fn().mockResolvedValue({ contextSummary: '摘要', summaryUpToMessageId: 2 })
  };
  const activeStreams = new ActiveStreamRegistry();
  const controller = new ChatController(chatService as never, activeStreams);
  const response = new FakeResponse();

  return { controller, chatService, response, saveAssistantMsg: save, commitRewrite, stream, activeStreams };
};

const start = async (controller: ChatController, response: FakeResponse) => {
  await controller.chatStream(
    { messages: [{ role: 'user', content: '你好' }] } as never,
    { sub: 'user-1' } as never,
    response as never
  );
};

describe('chat stream failure and interruption', () => {
  it('saves the partial answer and emits a timeout event when the upstream times out after streaming started', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', modelChunk('已经生成的部分'));
    stream.emit('error', Object.assign(new Error('timeout of 120000ms exceeded'), { code: 'ETIMEDOUT' }));
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(saveAssistantMsg).toHaveBeenCalledWith('user-1', 'session-1', '已经生成的部分', '', ACTIVE_MODEL_ID, null);
    expect(response.text).toContain('event: error');
    expect(parseErrorEvents(response.text)).toEqual([
      expect.objectContaining({ type: 'chat-error', code: 'timeout', message: expect.stringContaining('超时') })
    ]);
    expect(response.writableEnded).toBe(true);
  });

  it('emits a connection/upstream failure event instead of silently ending after headers were sent', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', modelChunk('写到一半'));
    stream.emit('error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledWith('user-1', 'session-1', '写到一半', '', ACTIVE_MODEL_ID, null);
    expect(parseErrorEvents(response.text)).toEqual([
      expect.objectContaining({ code: 'connection_closed', message: expect.stringContaining('连接中断') })
    ]);
    expect(response.writableEnded).toBe(true);
  });

  it('treats an upstream abort as a stream error, not a client disconnect', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', modelChunk('上游中断前的正文'));
    stream.emit('aborted');
    stream.emit('error', Object.assign(new Error('aborted'), { code: 'ECONNRESET' }));
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(saveAssistantMsg).toHaveBeenCalledWith('user-1', 'session-1', '上游中断前的正文', '', ACTIVE_MODEL_ID, null);
    expect(parseErrorEvents(response.text)).toEqual([
      expect.objectContaining({ code: 'connection_closed', message: expect.stringContaining('连接中断') })
    ]);
    expect(response.writableEnded).toBe(true);
  });

  it('does not save or leave an empty assistant message when the client stops before any content', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    response.emit('close');
    await tick();

    expect(saveAssistantMsg).not.toHaveBeenCalled();
    expect(stream.destroy).toHaveBeenCalledTimes(1);
    expect(response.text).toBe('');
  });

  it('saves the generated answer once when the client disconnects, without duplicating on later end/error', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', modelChunk('停止前的正文'));
    response.emit('close');
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(saveAssistantMsg).toHaveBeenCalledWith('user-1', 'session-1', '停止前的正文', '', ACTIVE_MODEL_ID, null);
    expect(stream.destroy).toHaveBeenCalledTimes(1);

    stream.emit('end');
    stream.emit('error', new Error('destroyed'));
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(response.text).not.toContain('event: error');
  });

  it('does not save an empty assistant message when the stream ends without any content', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('end');
    await tick();

    expect(saveAssistantMsg).not.toHaveBeenCalled();
    expect(response.text).not.toContain('event: error');
    expect(response.writableEnded).toBe(true);
  });

  it('tells the client when the assistant answer could not be saved', async () => {
    const saveAssistantMsg = jest.fn().mockRejectedValue(new Error('database unavailable'));
    const { controller, response, stream } = setup(saveAssistantMsg);
    await start(controller, response);

    stream.emit('data', modelChunk('完整回答'));
    stream.emit('end');
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(parseErrorEvents(response.text)).toEqual([
      expect.objectContaining({ code: 'save_failed', message: expect.stringContaining('未能保存') })
    ]);
    expect(response.writableEnded).toBe(true);
  });

  it('returns a classified JSON error when the stream fails before sending headers', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('error', Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }));
    await tick();

    expect((response.jsonBody as { message: string }).message).toContain('超时');
    expect(response.headers['Content-Type']).toBe('application/json; charset=utf-8');
    expect(saveAssistantMsg).not.toHaveBeenCalled();
    expect(response.writableEnded).toBe(true);
  });

  it('includes userMessageId in the JSON error when the stream fails before the first byte is written', async () => {
    const { controller, chatService, response, stream, saveAssistantMsg } = setup();
    chatService.chatStream.mockResolvedValueOnce({
      stream,
      sessionId: 'session-1',
      provider: 'openai_compatible',
      modelId: ACTIVE_MODEL_ID,
      userMessageId: 12
    });
    await start(controller, response);

    stream.emit('error', Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }));
    await tick();

    expect(response.headersSent).toBe(true);
    expect(response.jsonBody).toEqual(
      expect.objectContaining({
        code: 500,
        data: expect.objectContaining({ code: 'timeout', sessionId: 'session-1', userMessageId: 12 })
      })
    );
    expect(saveAssistantMsg).not.toHaveBeenCalled();
    expect(response.writableEnded).toBe(true);
  });

  it('writes save_failed over the still-open SSE when the client stops via cancel and saving fails', async () => {
    const saveAssistantMsg = jest.fn().mockRejectedValue(new Error('database unavailable'));
    const { controller, response, stream } = setup(saveAssistantMsg);
    await start(controller, response);

    stream.emit('data', modelChunk('停止前的正文'));
    await controller.cancelStream({ sessionId: 'session-1' } as never, { sub: 'user-1' } as never);
    await tick();

    expect(stream.destroy).toHaveBeenCalledTimes(1);
    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(saveAssistantMsg).toHaveBeenCalledWith('user-1', 'session-1', '停止前的正文', '', ACTIVE_MODEL_ID, null);
    expect(parseErrorEvents(response.text)).toEqual([
      expect.objectContaining({ code: 'save_failed', message: expect.stringContaining('未能保存') })
    ]);
    expect(response.writableEnded).toBe(true);
  });

  it('does not treat a destroy-induced stream error during cancel as an upstream failure', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    stream.destroy.mockImplementation(() => {
      stream.emit('error', Object.assign(new Error('destroyed'), { code: 'ERR_STREAM_DESTROYED' }));
    });
    await start(controller, response);

    stream.emit('data', modelChunk('停止前的正文'));
    await controller.cancelStream({ sessionId: 'session-1' } as never, { sub: 'user-1' } as never);
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(parseErrorEvents(response.text)).toEqual([]);
    expect(response.writableEnded).toBe(true);
  });

  it('ends quietly when the client stops via cancel and the partial answer saves successfully', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', modelChunk('停止前的正文'));
    await controller.cancelStream({ sessionId: 'session-1' } as never, { sub: 'user-1' } as never);
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(response.text).not.toContain('event: error');
    expect(response.writableEnded).toBe(true);
  });

  it('returns success idempotently when cancel arrives after the stream already ended', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('end');
    await tick();

    await expect(
      controller.cancelStream({ sessionId: 'session-1' } as never, { sub: 'user-1' } as never)
    ).resolves.toBeInstanceOf(StandardResponse);

    expect(saveAssistantMsg).not.toHaveBeenCalled();
    expect(stream.destroy).not.toHaveBeenCalled();
  });

  it('ignores a cancel from another user', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', modelChunk('别人的会话'));
    await controller.cancelStream({ sessionId: 'session-1' } as never, { sub: 'user-2' } as never);
    await tick();

    expect(stream.destroy).not.toHaveBeenCalled();
    expect(saveAssistantMsg).not.toHaveBeenCalled();
    expect(response.writableEnded).toBe(false);
  });

  it('saves reasoning-only answers as an assistant message with empty content when the stream ends', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', reasoningChunk('先把思路想清楚'));
    stream.emit('end');
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(saveAssistantMsg).toHaveBeenCalledWith('user-1', 'session-1', '', '先把思路想清楚', ACTIVE_MODEL_ID, null);
    expect(response.text).not.toContain('event: error');
    expect(response.writableEnded).toBe(true);
  });

  it('includes the saved reasoning-only failure assistant id in the SSE error event', async () => {
    const saveAssistantMsg = jest.fn().mockResolvedValue({ id: 8 });
    const { controller, response, stream } = setup(saveAssistantMsg);
    await start(controller, response);

    stream.emit('data', reasoningChunk('只输出了推理内容'));
    stream.emit('error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledWith('user-1', 'session-1', '', '只输出了推理内容', ACTIVE_MODEL_ID, null);
    expect(parseErrorEvents(response.text)).toEqual([
      expect.objectContaining({ code: 'connection_closed', assistantMessageId: 8 })
    ]);
    expect(response.writableEnded).toBe(true);
  });

  it('omits assistantMessageId when no failure assistant was saved or saving failed', async () => {
    const unsaved = setup();
    await start(unsaved.controller, unsaved.response);
    unsaved.stream.emit('data', emptyDeltaChunk());
    unsaved.stream.emit('error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    await tick();

    expect(unsaved.saveAssistantMsg).not.toHaveBeenCalled();
    expect(parseErrorEvents(unsaved.response.text)).toEqual([expect.objectContaining({ code: 'connection_closed' })]);
    expect(parseErrorEvents(unsaved.response.text)[0]).not.toHaveProperty('assistantMessageId');

    const failingSave = jest.fn().mockRejectedValue(new Error('database unavailable'));
    const failed = setup(failingSave);
    await start(failed.controller, failed.response);
    failed.stream.emit('data', reasoningChunk('推理内容'));
    failed.stream.emit('error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    await tick();

    const events = parseErrorEvents(failed.response.text);
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'connection_closed' }),
        expect.objectContaining({ code: 'save_failed' })
      ])
    );
    for (const event of events) {
      expect(event).not.toHaveProperty('assistantMessageId');
    }
  });

  it('saves reasoning-only answers when the client disconnects without any content', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', reasoningChunk('只收到了思考'));
    response.emit('close');
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(saveAssistantMsg).toHaveBeenCalledWith('user-1', 'session-1', '', '只收到了思考', ACTIVE_MODEL_ID, null);
    expect(stream.destroy).toHaveBeenCalledTimes(1);
  });

  it('saves reasoning-only answers when the client stops via cancel', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', reasoningChunk('取消前的思考'));
    await controller.cancelStream({ sessionId: 'session-1' } as never, { sub: 'user-1' } as never);
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(saveAssistantMsg).toHaveBeenCalledWith('user-1', 'session-1', '', '取消前的思考', ACTIVE_MODEL_ID, null);
    expect(response.writableEnded).toBe(true);
  });

  it('still does not save anything when cancel arrives before content and reasoning exist', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    await controller.cancelStream({ sessionId: 'session-1' } as never, { sub: 'user-1' } as never);
    await tick();

    expect(saveAssistantMsg).not.toHaveBeenCalled();
    expect(stream.destroy).toHaveBeenCalledTimes(1);
    expect(response.text).not.toContain('event: error');
    expect(response.writableEnded).toBe(true);
  });

  it('reports an upstream object error frame instead of ending silently, and keeps the generated content', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', modelChunk('已经生成的正文'));
    stream.emit(
      'data',
      upstreamErrorChunk({ message: 'Insufficient Balance', type: 'cc_quota', code: 'insufficient_balance' })
    );
    stream.emit('end');
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(saveAssistantMsg).toHaveBeenCalledWith(
      'user-1',
      'session-1',
      `已经生成的正文\n\n${QUOTA_EXHAUSTED_MESSAGE}`,
      '',
      ACTIVE_MODEL_ID,
      null
    );
    expect(parseErrorEvents(response.text)).toEqual([
      expect.objectContaining({ code: QUOTA_EXHAUSTED_CODE, message: QUOTA_EXHAUSTED_MESSAGE })
    ]);
    expect(response.writableEnded).toBe(true);
  });

  it('reports an upstream string error frame and keeps reasoning-only output', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', reasoningChunk('额度用完前的思考'));
    stream.emit('data', upstreamErrorChunk('Insufficient Balance'));
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledTimes(1);
    expect(saveAssistantMsg).toHaveBeenCalledWith(
      'user-1',
      'session-1',
      QUOTA_EXHAUSTED_MESSAGE,
      '额度用完前的思考',
      ACTIVE_MODEL_ID,
      null
    );
    expect(parseErrorEvents(response.text)).toEqual([
      expect.objectContaining({ code: QUOTA_EXHAUSTED_CODE, message: QUOTA_EXHAUSTED_MESSAGE })
    ]);
    expect(response.writableEnded).toBe(true);
  });

  it('returns a classified JSON quota error when opening the upstream stream fails', async () => {
    const { controller, chatService, response, saveAssistantMsg } = setup();
    chatService.chatStream.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 403'), {
        sessionId: 'session-1',
        upstreamBody: JSON.stringify({ error: { message: 'Free quota exhausted', code: 'Arrearage' } }),
        upstreamStatus: 403
      })
    );

    await start(controller, response);

    const body = response.jsonBody as { message: string; data?: { code?: string; sessionId?: string } };
    expect(body.message).toBe(QUOTA_EXHAUSTED_MESSAGE);
    expect(body.data).toEqual({ code: QUOTA_EXHAUSTED_CODE, sessionId: 'session-1' });
    expect(response.headers['session-id']).toBe('session-1');
    expect(response.headers['Content-Type']).toBe('application/json; charset=utf-8');
    expect(saveAssistantMsg).not.toHaveBeenCalled();
    expect(response.writableEnded).toBe(true);
  });

  it('redacts Authorization Bearer token and sensitive URL query params from error logs on upstream 401', async () => {
    const { controller, chatService, response } = setup();
    const loggerSpy = jest
      .spyOn((controller as unknown as { logger: { error: (...args: unknown[]) => void } }).logger, 'error')
      .mockImplementation(() => undefined);
    const syntheticToken = 'sk-synth-bearer-token-do-not-log';
    const syntheticQuerySecret = 'sk-query-secret-do-not-log';

    chatService.chatStream.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 401'), {
        code: 'ERR_BAD_REQUEST',
        sessionId: 'session-1',
        keySource: 'user',
        upstreamStatus: 401,
        response: { status: 401 },
        config: {
          url: `https://api.deepseek.com/v1/chat/completions?api_key=${syntheticQuerySecret}&debug=1`,
          headers: {
            Authorization: `Bearer ${syntheticToken}`
          }
        }
      })
    );

    await start(controller, response);

    expect(loggerSpy).toHaveBeenCalledTimes(1);
    const loggedArgs = loggerSpy.mock.calls[0];
    const serialized = loggedArgs.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' ');

    expect(serialized).toContain('status=401');
    expect(serialized).toContain('code=ERR_BAD_REQUEST');
    expect(serialized).toContain('url=https://api.deepseek.com/v1/chat/completions');
    expect(serialized).toContain('Request failed with status code 401');
    expect(serialized).not.toContain(syntheticToken);
    expect(serialized).not.toContain(syntheticQuerySecret);
    expect(serialized).not.toContain('Authorization');
    expect(serialized).not.toContain('api_key');

    loggerSpy.mockRestore();
  });
});

describe('chat stream rewrite persistence', () => {
  const editRewrite = {
    type: 'edit' as const,
    sessionId: 'session-1',
    userMessageId: 12,
    content: '改写后的问题'
  };

  it('commits the rewrite on successful end and does not append a second assistant row', async () => {
    const { controller, response, saveAssistantMsg, commitRewrite, stream } = setup(undefined, {
      rewrite: editRewrite
    });
    await start(controller, response);

    stream.emit('data', modelChunk('新的回答'));
    stream.emit('end');
    await tick();

    expect(commitRewrite).toHaveBeenCalledTimes(1);
    expect(commitRewrite).toHaveBeenCalledWith('user-1', editRewrite, '新的回答', '', null);
    expect(saveAssistantMsg).not.toHaveBeenCalled();
    expect(response.writableEnded).toBe(true);
  });

  it('commits a rewrite when the user stops after some content was generated', async () => {
    const { controller, response, saveAssistantMsg, commitRewrite, stream, chatService } = setup(undefined, {
      rewrite: editRewrite
    });
    await start(controller, response);

    stream.emit('data', modelChunk('停在这里'));
    await controller.cancelStream({ sessionId: 'session-1' } as never, { sub: 'user-1' } as never);
    await tick();

    expect(commitRewrite).toHaveBeenCalledTimes(1);
    expect(commitRewrite).toHaveBeenCalledWith('user-1', editRewrite, '停在这里', '', null);
    expect(saveAssistantMsg).not.toHaveBeenCalled();
    expect(chatService.commitRewrite).toHaveBeenCalled();
  });

  it('does not mutate history when a mid-stream error happens during rewrite', async () => {
    const { controller, response, saveAssistantMsg, commitRewrite, stream } = setup(undefined, {
      rewrite: editRewrite
    });
    await start(controller, response);

    stream.emit('data', modelChunk('写到一半'));
    stream.emit('error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    await tick();

    expect(commitRewrite).not.toHaveBeenCalled();
    expect(saveAssistantMsg).not.toHaveBeenCalled();
    expect(parseErrorEvents(response.text)).toEqual([
      expect.objectContaining({ code: 'connection_closed', message: expect.stringContaining('连接中断') })
    ]);
  });

  it('does not persist a quota notice as a successful rewrite', async () => {
    const { controller, response, saveAssistantMsg, commitRewrite, stream } = setup(undefined, {
      rewrite: editRewrite
    });
    await start(controller, response);

    stream.emit('data', modelChunk('额度用完前'));
    stream.emit('data', upstreamErrorChunk('Insufficient Balance'));
    await tick();

    expect(commitRewrite).not.toHaveBeenCalled();
    expect(saveAssistantMsg).not.toHaveBeenCalled();
    expect(parseErrorEvents(response.text)).toEqual([
      expect.objectContaining({ code: QUOTA_EXHAUSTED_CODE, message: QUOTA_EXHAUSTED_MESSAGE })
    ]);
  });

  it('does not commit a rewrite when the client disconnects mid-stream', async () => {
    const { controller, response, saveAssistantMsg, commitRewrite, stream } = setup(undefined, {
      rewrite: editRewrite
    });
    await start(controller, response);

    stream.emit('data', modelChunk('断开前的正文'));
    response.emit('close');
    await tick();

    expect(commitRewrite).not.toHaveBeenCalled();
    expect(saveAssistantMsg).not.toHaveBeenCalled();
  });
});

describe('chat stream concurrency and thinking pass-through', () => {
  it('returns persisted user and assistant message ids in the JSON pre-stream failure response', async () => {
    const { controller, chatService, response } = setup();
    chatService.chatStream.mockRejectedValueOnce(
      Object.assign(new Error('Free quota exhausted'), {
        keySource: 'user',
        sessionId: 'session-1',
        userMessageId: 12,
        assistantMessageId: 15
      })
    );

    await controller.chatStream(
      { sessionId: 'session-1', messages: [{ role: 'user', content: '你好' }] } as never,
      { sub: 'user-1' } as never,
      response as never
    );

    expect(chatService.chatStream).toHaveBeenCalledTimes(1);
    expect(response.jsonBody).toEqual(
      expect.objectContaining({
        code: 500,
        data: expect.objectContaining({
          code: QUOTA_EXHAUSTED_CODE,
          sessionId: 'session-1',
          userMessageId: 12,
          assistantMessageId: 15
        })
      })
    );
  });

  it('includes the persisted user message id in stream error events', async () => {
    const { controller, chatService, response, stream } = setup();
    chatService.chatStream.mockResolvedValueOnce({
      stream,
      sessionId: 'session-1',
      provider: 'openai_compatible',
      modelId: ACTIVE_MODEL_ID,
      userMessageId: 12
    });

    await start(controller, response);
    stream.emit('data', modelChunk('写到一半'));
    stream.emit('error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    await tick();

    expect(parseErrorEvents(response.text)[0]).toEqual(
      expect.objectContaining({ code: 'connection_closed', userMessageId: 12 })
    );
  });

  it('rejects a concurrent new stream for a session that already has an active stream', async () => {
    const { controller, chatService, activeStreams } = setup();
    activeStreams.set('session-1', { userId: 'user-1', cancel: jest.fn(async () => undefined) });

    await expect(
      controller.chatStream(
        { sessionId: 'session-1', messages: [{ role: 'user', content: '并发再问' }] } as never,
        { sub: 'user-1' } as never,
        new FakeResponse() as never
      )
    ).rejects.toBeInstanceOf(ConflictException);
    expect(chatService.chatStream).not.toHaveBeenCalled();
  });

  it("does not block another user who passes someone else's active session id", async () => {
    const { controller, chatService, activeStreams, stream } = setup();
    activeStreams.set('session-1', { userId: 'user-2', cancel: jest.fn(async () => undefined) });
    const response = new FakeResponse();

    await controller.chatStream(
      { sessionId: 'session-1', messages: [{ role: 'user', content: '你好' }] } as never,
      { sub: 'user-1' } as never,
      response as never
    );

    expect(chatService.chatStream).toHaveBeenCalledTimes(1);
    stream.emit('end');
    await tick();
    expect(response.writableEnded).toBe(true);
  });

  it('passes enableThinking through to chatStream', async () => {
    const { controller, chatService } = setup();

    await controller.chatStream(
      {
        sessionId: 'session-1',
        modelId: 'qwen3.8-flash',
        enableThinking: false,
        messages: [{ role: 'user', content: '你好' }]
      } as never,
      { sub: 'user-1' } as never,
      new FakeResponse() as never
    );

    expect(chatService.chatStream).toHaveBeenCalledWith(
      'user-1',
      [{ role: 'user', content: '你好' }],
      'session-1',
      'qwen3.8-flash',
      undefined,
      { sessionId: 'session-1', editUserMessageId: undefined, regenerateAssistantMessageId: undefined },
      undefined,
      false
    );
  });
});

describe('chat stream usage pass-through', () => {
  const usageChunk = (usage: unknown) => Buffer.from(`data: ${JSON.stringify({ usage })}\n\n`);

  it('passes parsed trailing usage to saveAssistantMsg when the stream sends usage', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', modelChunk('答案'));
    stream.emit('data', usageChunk({ prompt_tokens: 12, completion_tokens: 34 }));
    stream.emit('end');
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledWith('user-1', 'session-1', '答案', '', ACTIVE_MODEL_ID, {
      promptTokens: 12,
      completionTokens: 34
    });
    expect(response.text).not.toContain('event: error');
  });

  it('keeps usage null and does not fail the stream when the usage frame is invalid', async () => {
    const { controller, response, saveAssistantMsg, stream } = setup();
    await start(controller, response);

    stream.emit('data', modelChunk('答案'));
    stream.emit('data', usageChunk({ prompt_tokens: -1, completion_tokens: 'bad' }));
    stream.emit('end');
    await tick();

    expect(saveAssistantMsg).toHaveBeenCalledWith('user-1', 'session-1', '答案', '', ACTIVE_MODEL_ID, null);
    expect(response.text).not.toContain('event: error');
  });

  it('passes parsed usage to commitRewrite when committing a rewrite', async () => {
    const editRewrite = { type: 'edit' as const, sessionId: 'session-1', userMessageId: 12, content: '改写' };
    const { controller, response, commitRewrite, stream } = setup(undefined, { rewrite: editRewrite });
    await start(controller, response);

    stream.emit('data', modelChunk('新答案'));
    stream.emit('data', usageChunk({ prompt_tokens: 20, completion_tokens: 5 }));
    stream.emit('end');
    await tick();

    expect(commitRewrite).toHaveBeenCalledWith('user-1', editRewrite, '新答案', '', {
      promptTokens: 20,
      completionTokens: 5
    });
  });
});

describe('chat compress endpoint', () => {
  it('holds the active stream placeholder lock while compressing and releases it afterwards', async () => {
    const { controller, chatService, activeStreams } = setup();
    let resolveCompress: (value: unknown) => void = () => undefined;
    chatService.compressSessionSummary.mockReturnValue(
      new Promise((resolve) => {
        resolveCompress = resolve;
      })
    );

    const pending = controller.compress({ sessionId: ' session-1 ' } as never, { sub: 'user-1' } as never);
    await tick();

    expect(chatService.findCompressBinding).toHaveBeenCalledWith('user-1', 'session-1');
    expect(activeStreams.has('session-1')).toBe(true);
    await expect(
      controller.compress({ sessionId: 'session-1' } as never, { sub: 'user-1' } as never)
    ).rejects.toBeInstanceOf(ConflictException);

    resolveCompress({ contextSummary: '摘要', summaryUpToMessageId: 2 });
    await expect(pending).resolves.toEqual({ contextSummary: '摘要', summaryUpToMessageId: 2 });
    expect(activeStreams.has('session-1')).toBe(false);
  });

  it('rejects while another stream is active or the session is missing', async () => {
    const { controller, chatService, activeStreams } = setup();
    activeStreams.set('session-1', { userId: 'user-1', cancel: jest.fn(async () => undefined) });

    await expect(
      controller.compress({ sessionId: 'session-1' } as never, { sub: 'user-1' } as never)
    ).rejects.toBeInstanceOf(ConflictException);
    expect(chatService.compressSessionSummary).not.toHaveBeenCalled();

    chatService.findCompressBinding.mockRejectedValueOnce(new BadRequestException('会话不存在'));
    await expect(
      controller.compress({ sessionId: 'missing' } as never, { sub: 'user-1' } as never)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a blank sessionId before touching the service', async () => {
    const { controller, chatService } = setup();
    await expect(controller.compress({ sessionId: '   ' } as never, { sub: 'user-1' } as never)).rejects.toBeInstanceOf(
      BadRequestException
    );
    expect(chatService.findCompressBinding).not.toHaveBeenCalled();
  });
});
