import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PromptPresetService } from './prompt-preset.service';

const presetRow = {
  id: 'preset-1',
  name: '代码审查',
  content: '你是一名资深代码审查员。',
  sortOrder: 0,
  createTime: new Date('2026-12-01T00:00:00.000Z'),
  updateTime: new Date('2026-12-01T00:00:00.000Z')
};

const makeService = (prisma: Record<string, unknown>) => new PromptPresetService(prisma as never);

describe('PromptPresetService.list', () => {
  it('只查询当前用户的个人预设并按 sortOrder 升序返回', async () => {
    const findMany = jest.fn().mockResolvedValue([presetRow]);
    const service = makeService({ userPromptPreset: { findMany } });

    const result = await service.list('user-1');

    expect(findMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
      orderBy: [{ sortOrder: 'asc' }, { createTime: 'asc' }],
      select: expect.objectContaining({ id: true, name: true, content: true, sortOrder: true })
    });
    expect(result).toEqual([presetRow]);
  });
});

describe('PromptPresetService.create', () => {
  let findUnique: jest.Mock;
  let count: jest.Mock;
  let aggregate: jest.Mock;
  let create: jest.Mock;
  let queryRaw: jest.Mock;
  let transaction: jest.Mock;
  let tx: Record<string, jest.Mock>;
  let service: PromptPresetService;

  beforeEach(() => {
    findUnique = jest.fn();
    count = jest.fn().mockResolvedValue(0);
    aggregate = jest.fn().mockResolvedValue({ _max: { sortOrder: null } });
    create = jest.fn().mockResolvedValue(presetRow);
    queryRaw = jest.fn().mockResolvedValue([{ id: 'user-1' }]);
    tx = {
      $queryRaw: queryRaw,
      userPromptPreset: { count, aggregate, create }
    };
    transaction = jest.fn((fn: (client: typeof tx) => unknown) => fn(tx));
    service = makeService({
      $transaction: transaction,
      userPromptPreset: { findUnique }
    });
  });

  it('在事务内先锁定当前用户行再校验 20 条上限，并写入 trim 后的名称与正文', async () => {
    aggregate.mockResolvedValue({ _max: { sortOrder: 4 } });
    create.mockResolvedValue({ ...presetRow, name: '需求提炼', sortOrder: 5 });

    const result = await service.create('user-1', '  需求提炼  ', '  提炼缺陷要点  ');

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(queryRaw).toHaveBeenCalledWith(expect.arrayContaining([expect.stringContaining('FOR UPDATE')]), 'user-1');
    expect(count).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(create).toHaveBeenCalledWith({
      data: { userId: 'user-1', name: '需求提炼', content: '提炼缺陷要点', sortOrder: 5 },
      select: expect.objectContaining({ id: true, name: true, content: true })
    });
    expect(result.name).toBe('需求提炼');
  });

  it('名称或正文边界非法时直接返回 400，不开启事务', async () => {
    await expect(service.create('user-1', '   ', '正文')).rejects.toThrow('请输入预设名称');
    await expect(service.create('user-1', '一'.repeat(21), '正文')).rejects.toThrow('预设名称不能超过 20 字');
    await expect(service.create('user-1', '名称', '   ')).rejects.toThrow('提示词正文不能为空');
    await expect(service.create('user-1', '名称', '字'.repeat(2001))).rejects.toThrow(
      '超出 2,000 字上限，请精简后保存'
    );

    expect(transaction).not.toHaveBeenCalled();
  });

  it('名称 20 字与正文 2000 字属于合法边界', async () => {
    const name = '一'.repeat(20);
    const content = '字'.repeat(2000);
    create.mockResolvedValue({ ...presetRow, name, content });

    await expect(service.create('user-1', name, content)).resolves.toMatchObject({ name, content });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ name, content }) }));
  });

  it('已有 20 条时拒绝新建且不执行写入', async () => {
    count.mockResolvedValue(20);

    await expect(service.create('user-1', '新预设', '正文')).rejects.toThrow(
      '个人预设已达 20 条上限，请先删除旧预设后再新建'
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('写入触发唯一键 P2002 时映射为 400 同名提示', async () => {
    create.mockRejectedValue({ code: 'P2002', meta: { target: ['userId', 'name'] } });

    await expect(service.create('user-1', '代码审查', '正文')).rejects.toThrow('已有同名预设，请更换名称');
  });

  it('其他数据库错误保持原样抛出，不误映射为同名', async () => {
    const error = new Error('connection lost');
    create.mockRejectedValue(error);

    await expect(service.create('user-1', '代码审查', '正文')).rejects.toBe(error);
  });
});

describe('PromptPresetService.update 与 delete 归属权校验', () => {
  let findUnique: jest.Mock;
  let update: jest.Mock;
  let remove: jest.Mock;
  let service: PromptPresetService;

  beforeEach(() => {
    findUnique = jest.fn().mockResolvedValue({ id: 'preset-1', userId: 'user-1' });
    update = jest.fn().mockResolvedValue(presetRow);
    remove = jest.fn().mockResolvedValue(presetRow);
    service = makeService({ userPromptPreset: { findUnique, update, delete: remove } });
  });

  it('更新前校验归属并 trim 名称与正文', async () => {
    const result = await service.update('preset-1', 'user-1', '  新名称  ', '  新正文  ');

    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'preset-1' },
      select: { id: true, userId: true }
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'preset-1' },
      data: { name: '新名称', content: '新正文' },
      select: expect.objectContaining({ id: true })
    });
    expect(result).toEqual(presetRow);
  });

  it('更新时名称或正文超界返回 400，且不执行更新', async () => {
    await expect(service.update('preset-1', 'user-1', '一'.repeat(21), '正文')).rejects.toThrow(
      '预设名称不能超过 20 字'
    );
    await expect(service.update('preset-1', 'user-1', '名称', '字'.repeat(2001))).rejects.toThrow(
      '超出 2,000 字上限，请精简后保存'
    );
    await expect(service.update('preset-1', 'user-1', '   ', '正文')).rejects.toThrow('请输入预设名称');
    expect(update).not.toHaveBeenCalled();
  });

  it('更新触发 P2002 时映射为 400 同名提示', async () => {
    update.mockRejectedValue({ code: 'P2002' });

    await expect(service.update('preset-1', 'user-1', '已有名称', '正文')).rejects.toThrow('已有同名预设，请更换名称');
  });

  it('不存在返回 400，跨用户返回 403 且不更新不删除', async () => {
    findUnique.mockResolvedValueOnce(null);
    await expect(service.update('missing', 'user-1', '名称', '正文')).rejects.toBeInstanceOf(BadRequestException);

    findUnique.mockResolvedValueOnce({ id: 'preset-2', userId: 'user-2' });
    await expect(service.update('preset-2', 'user-1', '名称', '正文')).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();

    findUnique.mockResolvedValueOnce(null);
    await expect(service.delete('missing', 'user-1')).rejects.toBeInstanceOf(BadRequestException);

    findUnique.mockResolvedValueOnce({ id: 'preset-2', userId: 'user-2' });
    await expect(service.delete('preset-2', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(remove).not.toHaveBeenCalled();
  });

  it('删除当前用户自己的预设', async () => {
    const result = await service.delete('preset-1', 'user-1');

    expect(remove).toHaveBeenCalledWith({
      where: { id: 'preset-1' },
      select: expect.objectContaining({ id: true, name: true, content: true })
    });
    expect(result).toEqual(presetRow);
  });
});
