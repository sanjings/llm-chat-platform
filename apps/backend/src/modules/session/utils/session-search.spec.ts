import {
  escapeLikePattern,
  normalizeSessionSearchKeyword,
  SESSION_SEARCH_MAX_LENGTH,
  sessionSearchWhere
} from './session-search';

describe('sessionSearchWhere', () => {
  it('空关键词只按当前用户过滤，不改动列表范围', () => {
    expect(sessionSearchWhere('user-1')).toEqual({ userId: 'user-1' });
    expect(sessionSearchWhere('user-1', '   ')).toEqual({ userId: 'user-1' });
    expect(sessionSearchWhere('user-1', null)).toEqual({ userId: 'user-1' });
  });

  it('按标题或消息正文包含关键词，且始终带上当前用户', () => {
    expect(sessionSearchWhere('user-1', '  额度用尽  ')).toEqual({
      userId: 'user-1',
      OR: [{ title: { contains: '额度用尽' } }, { messages: { some: { content: { contains: '额度用尽' } } } }]
    });
  });

  it('不搜索思考过程，也不按其他用户的会话匹配', () => {
    const where = sessionSearchWhere('user-1', 'hello');
    expect(JSON.stringify(where)).not.toMatch(/reasoning/);
    expect(where).toEqual(
      expect.objectContaining({
        userId: 'user-1'
      })
    );
    expect(where).not.toEqual(expect.objectContaining({ userId: undefined }));
  });

  it('截断过长关键词，并转义 LIKE 通配符', () => {
    expect(normalizeSessionSearchKeyword(`  ${'a'.repeat(SESSION_SEARCH_MAX_LENGTH + 10)} `)?.length).toBe(
      SESSION_SEARCH_MAX_LENGTH
    );
    expect(escapeLikePattern('100%_off\\x')).toBe('100\\%\\_off\\\\x');
  });
});
