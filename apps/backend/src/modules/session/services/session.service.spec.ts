import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { SessionService } from './session.service';
import { ActiveStreamRegistry } from 'src/modules/chat/utils/active-stream-registry';

const ENV_KEY = 'PAGINATION_MAX_PAGE_SIZE';
const savedMaxPageSize = process.env[ENV_KEY];

const rows = [
  {
    id: 'session-1',
    title: '会话一',
    llmModelId: null,
    pinnedAt: null,
    createTime: new Date('2026-11-01T00:00:00.000Z'),
    updateTime: new Date('2026-11-01T00:00:00.000Z')
  }
];

describe('SessionService.getList 分页与置顶排序契约', () => {
  let findMany: jest.Mock;
  let count: jest.Mock;
  let service: SessionService;

  beforeEach(() => {
    delete process.env[ENV_KEY];
    findMany = jest.fn().mockResolvedValue(rows);
    count = jest.fn().mockResolvedValue(45);
    service = new SessionService({ session: { findMany, count } } as never, new ActiveStreamRegistry());
  });

  afterAll(() => {
    if (savedMaxPageSize === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = savedMaxPageSize;
  });

  it('按置顶时间倒序 + 创建时间倒序 + id 倒序分页查询，并返回 total 供前端判断末页', async () => {
    const result = await service.getList('user-1', 2, 20);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1' },
        orderBy: [{ pinnedAt: 'desc' }, { createTime: 'desc' }, { id: 'desc' }],
        skip: 20,
        take: 20,
        select: expect.objectContaining({ pinnedAt: true })
      })
    );
    expect(count).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(result).toEqual({ list: rows, total: 45, pageNo: 2, pageSize: 20 });
  });

  it('未传分页参数时只取第一页 20 条，不会一次返回全量', async () => {
    const result = await service.getList('user-1');

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 20 }));
    expect(result.pageNo).toBe(1);
    expect(result.pageSize).toBe(20);
  });

  it('部署配置上限时下调 pageSize 并据此计算 skip', async () => {
    process.env[ENV_KEY] = '10';

    const result = await service.getList('user-1', 3, 5000);

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 20, take: 10 }));
    expect(result.pageSize).toBe(10);
  });

  it('带关键词时只搜当前用户的匹配项，匹配的置顶项排在前面，非匹配置顶项不污染结果', async () => {
    const result = await service.getList('user-1', 1, 20, '额度');

    const where = {
      userId: 'user-1',
      OR: [{ title: { contains: '额度' } }, { messages: { some: { content: { contains: '额度' } } } }]
    };
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ pinnedAt: 'desc' }, { createTime: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: 20
      })
    );
    expect(count).toHaveBeenCalledWith({ where });
    expect(JSON.stringify(findMany.mock.calls[0][0].where)).not.toMatch(/reasoning/);
    expect(JSON.stringify(findMany.mock.calls[0][0].where)).not.toMatch(/pinnedAt/);
    expect(result.list).toEqual(rows);
  });

  it('空白关键词与不传关键词一样，返回当前用户的普通分页列表', async () => {
    await service.getList('user-1', 1, 20, '   ');
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'user-1' } }));
    expect(count).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
  });
});

describe('SessionService.updatePin 会话置顶与归属权校验', () => {
  let findUnique: jest.Mock;
  let update: jest.Mock;
  let service: SessionService;

  beforeEach(() => {
    findUnique = jest.fn();
    update = jest.fn();
    service = new SessionService({ session: { findUnique, update } } as never, new ActiveStreamRegistry());
  });

  it('置顶未置顶的会话时写入当前时间，取消置顶时清空 pinnedAt', async () => {
    findUnique.mockResolvedValueOnce({ id: 's1', userId: 'user-1', pinnedAt: null });
    update.mockResolvedValueOnce({ ...rows[0], id: 's1', pinnedAt: new Date('2026-12-10T00:00:00.000Z') });

    const pinned = await service.updatePin('s1', 'user-1', true);
    expect(pinned.pinnedAt).toBeInstanceOf(Date);
    expect(update.mock.calls[0][0].data.pinnedAt).toBeInstanceOf(Date);

    findUnique.mockResolvedValueOnce({
      id: 's1',
      userId: 'user-1',
      pinnedAt: new Date('2026-12-10T00:00:00.000Z')
    });
    update.mockResolvedValueOnce({ ...rows[0], id: 's1', pinnedAt: null });

    const unpinned = await service.updatePin('s1', 'user-1', false);
    expect(unpinned.pinnedAt).toBeNull();
    expect(update.mock.calls[1][0].data.pinnedAt).toBeNull();
  });

  it('重复置顶已置顶会话时保留原置顶时间', async () => {
    const existingPinnedAt = new Date('2026-12-01T10:00:00.000Z');
    findUnique.mockResolvedValue({ id: 's1', userId: 'user-1', pinnedAt: existingPinnedAt });
    update.mockResolvedValue({ ...rows[0], id: 's1', pinnedAt: existingPinnedAt });

    await service.updatePin('s1', 'user-1', true);
    expect(update.mock.calls[0][0].data.pinnedAt).toBe(existingPinnedAt);
  });

  it('拒绝操作不存在的会话或他人会话', async () => {
    findUnique.mockResolvedValueOnce(null);
    await expect(service.updatePin('missing', 'user-1', true)).rejects.toBeInstanceOf(BadRequestException);

    findUnique.mockResolvedValueOnce({ id: 's2', userId: 'user-2', pinnedAt: null });
    await expect(service.updatePin('s2', 'user-1', true)).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('SessionService.batchDelete 批量删除与归属权校验', () => {
  let findMany: jest.Mock;
  let deleteMany: jest.Mock;
  let service: SessionService;

  beforeEach(() => {
    findMany = jest.fn();
    deleteMany = jest.fn();
    service = new SessionService({ session: { findMany, deleteMany } } as never, new ActiveStreamRegistry());
  });

  it('去重后批量删除当前用户的多个会话，并返回实际删除的 ID 与数量', async () => {
    findMany.mockResolvedValue([
      { id: 's1', userId: 'user-1' },
      { id: 's2', userId: 'user-1' }
    ]);
    deleteMany.mockResolvedValue({ count: 2 });

    const result = await service.batchDelete(['s1', ' s2 ', 's1'], 'user-1');

    expect(findMany).toHaveBeenCalledWith({
      where: { id: { in: ['s1', 's2'] } },
      select: { id: true, userId: true }
    });
    expect(deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['s1', 's2'] }, userId: 'user-1' }
    });
    expect(result).toEqual({ deletedIds: ['s1', 's2'], deletedCount: 2 });
  });

  it('包含任意他人会话时整体拒绝（403），不删除任何会话也不计入已删除数', async () => {
    findMany.mockResolvedValue([
      { id: 's1', userId: 'user-1' },
      { id: 's-other', userId: 'user-2' }
    ]);

    await expect(service.batchDelete(['s1', 's-other'], 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('不存在或已删除的 ID 幂等跳过，不计入 deletedCount', async () => {
    findMany.mockResolvedValue([{ id: 's1', userId: 'user-1' }]);
    deleteMany.mockResolvedValue({ count: 1 });

    const result = await service.batchDelete(['s1', 'already-gone'], 'user-1');
    expect(result).toEqual({ deletedIds: ['s1'], deletedCount: 1 });

    findMany.mockResolvedValueOnce([]);
    const emptyResult = await service.batchDelete(['already-gone'], 'user-1');
    expect(emptyResult).toEqual({ deletedIds: [], deletedCount: 0 });
    expect(deleteMany).toHaveBeenCalledTimes(1);
  });

  it('空列表或全空白 ID 列表返回 400', async () => {
    await expect(service.batchDelete(['  ', ''], 'user-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(findMany).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
  });
});

describe('SessionService.createSession 首问标题清洗', () => {
  it('纯文件首问剥离协议块生成「分析 <文件名>」，图文混合取正文首行', async () => {
    const create = jest.fn().mockResolvedValue({ id: 's1', title: 'ok' });
    const service = new SessionService({ session: { create } } as never, new ActiveStreamRegistry());

    await service.createSession(
      'user-1',
      '<<<FILE name="server-error.log" size="10" lines="1">>>\nlog\n<<<END FILE>>>'
    );
    expect(create).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ title: '分析 server-error.log' }) })
    );

    await service.createSession(
      'user-1',
      '帮我排查超时\n\n<<<FILE name="server-error.log" size="10" lines="1">>>\nlog\n<<<END FILE>>>'
    );
    expect(create).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ title: '帮我排查超时' }) })
    );
  });
});

describe('SessionService.updateModel 会话内切换模型', () => {
  let findUnique: jest.Mock;
  let update: jest.Mock;
  let findProviderKeys: jest.Mock;
  let activeStreams: ActiveStreamRegistry;
  let service: SessionService;
  const savedDashscope = process.env.DASHSCOPE_API_KEY;
  const savedDeepseek = process.env.DEEPSEEK_API_KEY;
  const savedProvider = process.env.LLM_PROVIDER;
  const savedApiKey = process.env.LLM_API_KEY;
  const savedDashscopeModels = process.env.LLM_DASHSCOPE_MODELS;
  const savedDeepseekModels = process.env.LLM_DEEPSEEK_MODELS;

  beforeEach(() => {
    delete process.env.DASHSCOPE_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.LLM_PROVIDER;
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_DASHSCOPE_MODELS;
    delete process.env.LLM_DEEPSEEK_MODELS;
    findUnique = jest.fn().mockResolvedValue({ id: 's1', userId: 'user-1' });
    update = jest.fn().mockResolvedValue({ ...rows[0], id: 's1', llmModelId: 'qwen3.8-flash' });
    findProviderKeys = jest.fn().mockResolvedValue([]);
    activeStreams = new ActiveStreamRegistry();
    service = new SessionService(
      { session: { findUnique, update }, userProviderKey: { findMany: findProviderKeys } } as never,
      activeStreams
    );
  });

  afterEach(() => {
    const restore = (key: string, value: string | undefined) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    };
    restore('DASHSCOPE_API_KEY', savedDashscope);
    restore('DEEPSEEK_API_KEY', savedDeepseek);
    restore('LLM_PROVIDER', savedProvider);
    restore('LLM_API_KEY', savedApiKey);
    restore('LLM_DASHSCOPE_MODELS', savedDashscopeModels);
    restore('LLM_DEEPSEEK_MODELS', savedDeepseekModels);
  });

  it('校验归属并更新会话绑定模型，返回会话项', async () => {
    process.env.DASHSCOPE_API_KEY = 'platform-key';

    const result = await service.updateModel('s1', 'user-1', ' qwen3.8-flash ');

    expect(findUnique).toHaveBeenCalledWith({ where: { id: 's1' }, select: { id: true, userId: true } });
    expect(findProviderKeys).toHaveBeenCalledWith({ where: { userId: 'user-1' }, select: { provider: true } });
    expect(update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { llmModelId: 'qwen3.8-flash' },
      select: expect.objectContaining({ llmModelId: true })
    });
    expect(result.llmModelId).toBe('qwen3.8-flash');
  });

  it('匹配模型目录时大小写不敏感并写回目录内规范 ID', async () => {
    process.env.DASHSCOPE_API_KEY = 'platform-key';

    await service.updateModel('s1', 'user-1', 'QWEN3.8-FLASH');

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: { llmModelId: 'qwen3.8-flash' } }));
  });

  it('用户已配置对应服务商 Key 时也可切换到该模型', async () => {
    findProviderKeys.mockResolvedValue([{ provider: 'openai_compatible' }]);

    await service.updateModel('s1', 'user-1', 'deepseek-v4-pro');

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: { llmModelId: 'deepseek-v4-pro' } }));
  });

  it('不存在的会话返回 400，他人会话返回 403', async () => {
    findUnique.mockResolvedValueOnce(null);
    await expect(service.updateModel('missing', 'user-1', 'qwen3.8-flash')).rejects.toBeInstanceOf(BadRequestException);

    findUnique.mockResolvedValueOnce({ id: 's2', userId: 'user-2' });
    await expect(service.updateModel('s2', 'user-1', 'qwen3.8-flash')).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });

  it('流式进行中拒绝切换模型', async () => {
    process.env.DASHSCOPE_API_KEY = 'platform-key';
    activeStreams.set('s1', { userId: 'user-1', cancel: jest.fn(async () => undefined) });

    await expect(service.updateModel('s1', 'user-1', 'qwen3.8-flash')).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });

  it('目标模型不在目录或缺少可用 Key 时返回 400 且不更新', async () => {
    await expect(service.updateModel('s1', 'user-1', 'not-a-model')).rejects.toThrow('模型不可用');
    await expect(service.updateModel('s1', 'user-1', '   ')).rejects.toThrow('模型不能为空');
    await expect(service.updateModel('s1', 'user-1', 'qwen3.8-flash')).rejects.toThrow('未配置通义 DashScope API Key');
    await expect(service.updateModel('s1', 'user-1', 'deepseek-v4-pro')).rejects.toThrow('未配置 DeepSeek API Key');
    expect(update).not.toHaveBeenCalled();
  });
});

describe('SessionService.updateSummary 摘要编辑与清除', () => {
  let findUnique: jest.Mock;
  let update: jest.Mock;
  let activeStreams: ActiveStreamRegistry;
  let service: SessionService;

  beforeEach(() => {
    findUnique = jest.fn();
    update = jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
      ...rows[0],
      summaryUpToMessageId: 12,
      contextSummary: null,
      ...data
    }));
    activeStreams = new ActiveStreamRegistry();
    service = new SessionService({ session: { findUnique, update } } as never, activeStreams);
  });

  it('updates a non-empty summary while keeping the existing anchor', async () => {
    findUnique.mockResolvedValue({ id: 's1', userId: 'user-1', summaryUpToMessageId: 12 });

    const result = await service.updateSummary('s1', 'user-1', '  新的摘要  ');

    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 's1' },
      select: { id: true, userId: true, summaryUpToMessageId: true }
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { contextSummary: '新的摘要' },
      select: expect.objectContaining({ contextSummary: true, summaryUpToMessageId: true })
    });
    expect(result.contextSummary).toBe('新的摘要');
    expect(result.summaryUpToMessageId).toBe(12);
  });

  it('clears contextSummary and anchor for empty string, null, or undefined', async () => {
    findUnique.mockResolvedValue({ id: 's1', userId: 'user-1', summaryUpToMessageId: 12 });

    await service.updateSummary('s1', 'user-1', '   ');
    await service.updateSummary('s1', 'user-1', null);
    await service.updateSummary('s1', 'user-1', undefined);

    for (const call of update.mock.calls) {
      expect(call[0].data).toEqual({ contextSummary: null, summaryUpToMessageId: null });
      expect(call[0].select).toEqual(expect.objectContaining({ contextSummary: true, summaryUpToMessageId: true }));
    }
    expect(update).toHaveBeenCalledTimes(3);
  });

  it('rejects a non-empty summary without an anchor and over 4000 characters', async () => {
    findUnique.mockResolvedValue({ id: 's1', userId: 'user-1', summaryUpToMessageId: null });
    await expect(service.updateSummary('s1', 'user-1', '摘要')).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();

    findUnique.mockResolvedValue({ id: 's1', userId: 'user-1', summaryUpToMessageId: 12 });
    await expect(service.updateSummary('s1', 'user-1', '摘'.repeat(4001))).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects editing while streaming, for missing sessions, and cross-user sessions', async () => {
    findUnique.mockResolvedValueOnce({ id: 's1', userId: 'user-1', summaryUpToMessageId: 12 });
    activeStreams.set('s1', { userId: 'user-1', cancel: jest.fn(async () => undefined) });
    await expect(service.updateSummary('s1', 'user-1', '摘要')).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();

    activeStreams.clear();
    findUnique.mockResolvedValueOnce(null);
    await expect(service.updateSummary('missing', 'user-1', '摘要')).rejects.toBeInstanceOf(BadRequestException);

    findUnique.mockResolvedValueOnce({ id: 's2', userId: 'user-2', summaryUpToMessageId: 12 });
    await expect(service.updateSummary('s2', 'user-1', '摘要')).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('SessionService.findSessionForChat 摘要字段', () => {
  it('returns llmModelId, systemPrompt, contextSummary and summaryUpToMessageId', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      llmModelId: 'qwen3.8-flash',
      systemPrompt: '预设',
      contextSummary: '摘要',
      summaryUpToMessageId: 8
    });
    const service = new SessionService({ session: { findFirst } } as never, new ActiveStreamRegistry());

    await expect(service.findSessionForChat('user-1', 'session-1')).resolves.toEqual({
      llmModelId: 'qwen3.8-flash',
      systemPrompt: '预设',
      contextSummary: '摘要',
      summaryUpToMessageId: 8
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'session-1', userId: 'user-1' },
      select: { llmModelId: true, systemPrompt: true, contextSummary: true, summaryUpToMessageId: true }
    });
  });

  it('returns null when the session does not belong to the user', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const service = new SessionService({ session: { findFirst } } as never, new ActiveStreamRegistry());
    await expect(service.findSessionForChat('user-1', 'session-x')).resolves.toBeNull();
  });
});
