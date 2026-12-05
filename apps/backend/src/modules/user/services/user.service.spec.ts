import { BadRequestException, NotFoundException } from '@nestjs/common';
import { decryptSecret } from 'src/common/crypto/secret-box';
import { UserService } from './user.service';

const models = [
  {
    id: 'qwen3.7-plus',
    provider: 'dashscope' as const,
    available: true,
    unavailableReason: null
  },
  {
    id: 'deepseek-flash',
    provider: 'openai_compatible' as const,
    available: false,
    unavailableReason: '未配置 DeepSeek API Key，DeepSeek 模型不可选'
  }
];

describe('UserService default model', () => {
  let findUnique: jest.Mock;
  let update: jest.Mock;
  let listSelectableModelsForUser: jest.Mock;
  let defaultModelId: jest.Mock;
  let service: UserService;

  beforeEach(() => {
    findUnique = jest.fn();
    update = jest.fn();
    listSelectableModelsForUser = jest.fn().mockResolvedValue(models);
    defaultModelId = jest.fn().mockReturnValue('qwen3.7-plus');
    service = new UserService(
      { user: { findUnique, update } } as never,
      { listSelectableModelsForUser, defaultModelId } as never
    );
  });

  it('未设置个人默认时返回 null，生效值为系统默认', async () => {
    findUnique.mockResolvedValue({ defaultModelId: null });

    await expect(service.getDefaultModel('user-1')).resolves.toEqual({
      defaultModelId: null,
      effectiveModelId: 'qwen3.7-plus'
    });
  });

  it('已保存但当前不可用时保留已保存值，生效值回退到系统默认', async () => {
    findUnique.mockResolvedValue({ defaultModelId: 'deepseek-flash' });

    await expect(service.getDefaultModel('user-1')).resolves.toEqual({
      defaultModelId: 'deepseek-flash',
      effectiveModelId: 'qwen3.7-plus'
    });
  });

  it('用户不存在时 GET 抛出 NotFoundException', async () => {
    findUnique.mockResolvedValue(null);
    await expect(service.getDefaultModel('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('保存当前可用模型并返回已保存值与生效值', async () => {
    findUnique.mockResolvedValueOnce({ id: 'user-1' }).mockResolvedValueOnce({ defaultModelId: 'qwen3.7-plus' });
    update.mockResolvedValue({});

    await expect(service.setDefaultModel('user-1', '  qwen3.7-plus  ')).resolves.toEqual({
      defaultModelId: 'qwen3.7-plus',
      effectiveModelId: 'qwen3.7-plus'
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { defaultModelId: 'qwen3.7-plus' }
    });
  });

  it('拒绝保存不在当前部署列表中的模型', async () => {
    await expect(service.setDefaultModel('user-1', 'unknown-model')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setDefaultModel('user-1', 'unknown-model')).rejects.toThrow(
      '该模型不在当前部署的可选列表中，不能设为默认'
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('拒绝保存当前不可用的模型，并返回不可用原因', async () => {
    await expect(service.setDefaultModel('user-1', 'deepseek-flash')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setDefaultModel('user-1', 'deepseek-flash')).rejects.toThrow(
      '未配置 DeepSeek API Key，DeepSeek 模型不可选'
    );
    expect(update).not.toHaveBeenCalled();
  });
});

describe('UserService profile', () => {
  let findUnique: jest.Mock;
  let update: jest.Mock;
  let service: UserService;

  beforeEach(() => {
    findUnique = jest.fn();
    update = jest.fn();
    service = new UserService({ user: { findUnique, update } } as never, {} as never);
  });

  it('读取当前用户昵称和手机号', async () => {
    findUnique.mockResolvedValue({ nickname: '张三', phone: '13800138000' });
    await expect(service.getProfile('user-1')).resolves.toEqual({ nickname: '张三', phone: '13800138000' });
  });

  it('用户不存在时读取资料抛出 NotFoundException', async () => {
    findUnique.mockResolvedValue(null);
    await expect(service.getProfile('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('保存合法昵称后只更新 nickname，并返回最新资料', async () => {
    findUnique
      .mockResolvedValueOnce({ id: 'user-1' })
      .mockResolvedValueOnce({ nickname: '李四', phone: '13800138000' });
    update.mockResolvedValue({});

    await expect(service.updateProfile('user-1', '李四')).resolves.toEqual({
      nickname: '李四',
      phone: '13800138000'
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { nickname: '李四' }
    });
    expect(update.mock.calls[0][0].data).not.toHaveProperty('phone');
    expect(update.mock.calls[0][0].data).not.toHaveProperty('password');
  });

  it('拒绝空昵称、不足 2 个字符和超过 20 个字符，且不写入数据库', async () => {
    await expect(service.updateProfile('user-1', '')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updateProfile('user-1', '')).rejects.toThrow('昵称不能为空');
    await expect(service.updateProfile('user-1', '甲')).rejects.toThrow('昵称长度需为 2～20 个字符');
    await expect(service.updateProfile('user-1', '啊'.repeat(21))).rejects.toThrow('昵称长度需为 2～20 个字符');
    expect(update).not.toHaveBeenCalled();
  });

  it('允许保存 2 个字符和 20 个字符的合法昵称', async () => {
    findUnique
      .mockResolvedValueOnce({ id: 'user-1' })
      .mockResolvedValueOnce({ nickname: '小明', phone: '13800138000' })
      .mockResolvedValueOnce({ id: 'user-1' })
      .mockResolvedValueOnce({ nickname: '啊'.repeat(20), phone: '13800138000' });
    update.mockResolvedValue({});

    await expect(service.updateProfile('user-1', '小明')).resolves.toEqual({
      nickname: '小明',
      phone: '13800138000'
    });
    await expect(service.updateProfile('user-1', '啊'.repeat(20))).resolves.toEqual({
      nickname: '啊'.repeat(20),
      phone: '13800138000'
    });
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('用户不存在时更新资料抛出 NotFoundException', async () => {
    findUnique.mockResolvedValue(null);
    await expect(service.updateProfile('missing', '小明')).rejects.toBeInstanceOf(NotFoundException);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('UserService provider keys', () => {
  let findUnique: jest.Mock;
  let findMany: jest.Mock;
  let upsert: jest.Mock;
  let deleteMany: jest.Mock;
  let listSelectableModels: jest.Mock;
  let listSelectableModelsForUser: jest.Mock;
  let service: UserService;
  const catalog = [
    { id: 'qwen3.8-flash', provider: 'dashscope' as const, available: true, unavailableReason: null },
    {
      id: 'deepseek-flash',
      provider: 'openai_compatible' as const,
      available: false,
      unavailableReason: '未配置 DeepSeek API Key，DeepSeek 模型不可选'
    }
  ];

  beforeEach(() => {
    findUnique = jest.fn().mockResolvedValue({ id: 'user-1' });
    findMany = jest.fn().mockResolvedValue([]);
    upsert = jest.fn().mockResolvedValue({});
    deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    listSelectableModels = jest.fn().mockReturnValue(catalog);
    listSelectableModelsForUser = jest.fn().mockResolvedValue(catalog);
    process.env.JWT_SECRET = 'test-jwt-secret';
    delete process.env.USER_API_KEY_SECRET;
    service = new UserService(
      {
        user: { findUnique },
        userProviderKey: { findMany, upsert, deleteMany }
      } as never,
      { listSelectableModels, listSelectableModelsForUser, defaultModelId: jest.fn() } as never
    );
  });

  it('lists only configuration status and never echoes a saved key', async () => {
    findMany.mockResolvedValue([{ provider: 'dashscope', secret: 'enc:v1:should-not-leak' }]);
    const result = await service.listProviderKeys('user-1');
    expect(result).toEqual({
      providers: [
        { provider: 'dashscope', name: '通义千问', configured: true },
        { provider: 'openai_compatible', name: 'DeepSeek', configured: false }
      ]
    });
    expect(JSON.stringify(result)).not.toContain('enc:v1');
    expect(JSON.stringify(result)).not.toMatch(/sk-|api[_-]?key/i);
  });

  it('encrypts the key on save and returns only status', async () => {
    findMany.mockResolvedValue([{ provider: 'dashscope' }]);
    const result = await service.upsertProviderKey('user-1', 'dashscope', '  sk-user-secret  ');
    expect(upsert).toHaveBeenCalledTimes(1);
    const payload = upsert.mock.calls[0][0];
    expect(payload.create.secret).not.toBe('sk-user-secret');
    expect(payload.update.secret).not.toBe('sk-user-secret');
    expect(payload.create.secret).toMatch(/^enc:v1:/);
    expect(decryptSecret(payload.create.secret)).toBe('sk-user-secret');
    expect(JSON.stringify(result)).not.toContain('sk-user-secret');
  });

  it('clears a key so the provider is no longer configured', async () => {
    findMany.mockResolvedValue([]);
    const result = await service.clearProviderKey('user-1', 'dashscope');
    expect(deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1', provider: 'dashscope' } });
    expect(result.providers.find((item) => item.provider === 'dashscope')?.configured).toBe(false);
  });

  it('rejects an unknown provider', async () => {
    await expect(service.upsertProviderKey('user-1', 'unknown', 'sk-test')).rejects.toBeInstanceOf(BadRequestException);
    expect(upsert).not.toHaveBeenCalled();
  });
});
