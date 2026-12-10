import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { SessionService } from './session.service';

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
    service = new SessionService({ session: { findMany, count } } as never);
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
    service = new SessionService({ session: { findUnique, update } } as never);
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
    service = new SessionService({ session: { findMany, deleteMany } } as never);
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
