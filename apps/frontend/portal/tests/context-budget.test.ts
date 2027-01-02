import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  calcContextBudget,
  countSummaryChars,
  formatCompactNumber,
  formatTokenSplit,
  formatTokenTotal,
  isSummaryActive,
  resolveCompressPlan,
  resolveMessageUsage,
  resolveSummaryControlState,
  resolveSummaryDraftState,
  SUMMARY_MAX_CHARS,
  type ContextBudgetMessage
} from '../src/utils/contextBudget.ts';

const msg = (id: number | undefined, role: 'user' | 'assistant', content: string): ContextBudgetMessage => ({
  id,
  role,
  content
});

test('正常占用按消息数与字符数取较高比例，70% 预警、90% 高危', () => {
  const normal = calcContextBudget({
    messages: [msg(1, 'user', 'a'.repeat(100)), msg(2, 'assistant', 'b'.repeat(100))],
    maxMessages: 10,
    maxChars: 1000
  });
  assert.equal(normal.percent, 20);
  assert.equal(normal.state, 'normal');
  assert.equal(normal.nearLimit, false);
  assert.equal(normal.highRisk, false);
  assert.equal(normal.willTruncate, false);
  assert.equal(normal.effectiveCount, 2);
  assert.equal(normal.estimatedChars, 200);

  const warn = calcContextBudget({ messages: [msg(1, 'user', 'a'.repeat(800))], maxMessages: 10, maxChars: 1000 });
  assert.equal(warn.percent, 80);
  assert.equal(warn.state, 'warn');
  assert.equal(warn.nearLimit, true);
  assert.equal(warn.highRisk, false);

  const high = calcContextBudget({ messages: [msg(1, 'user', 'a'.repeat(900))], maxMessages: 10, maxChars: 1000 });
  assert.equal(high.percent, 90);
  assert.equal(high.state, 'warn');
  assert.equal(high.highRisk, true);

  const truncated = calcContextBudget({
    messages: Array.from({ length: 11 }, (_, index) => msg(index + 1, 'user', 'x')),
    maxMessages: 10,
    maxChars: 1000
  });
  assert.equal(truncated.percent, 100);
  assert.equal(truncated.willTruncate, true);
  assert.equal(truncated.highRisk, true);
  assert.equal(truncated.state, 'warn');
});

test('摘要生效时只计入系统提示词、摘要正文、锚点之后与未落库消息', () => {
  const messages: ContextBudgetMessage[] = [
    msg(1, 'user', 'a'.repeat(100)),
    { id: 2, role: 'assistant', content: 'b'.repeat(100), promptTokens: 10, completionTokens: 20 },
    msg(3, 'user', 'c'.repeat(100)),
    msg(4, 'assistant', 'd'.repeat(100)),
    { id: 5, role: 'user', content: 'e'.repeat(100) },
    { id: 6, role: 'assistant', content: 'f'.repeat(100), promptTokens: 100, completionTokens: 50 },
    { role: 'user', content: 'g'.repeat(30) }
  ];
  const budget = calcContextBudget({
    messages,
    systemPrompt: 'sys',
    contextSummary: 'S'.repeat(50),
    summaryUpToMessageId: 4,
    maxMessages: 10,
    maxChars: 1000
  });

  assert.equal(budget.summaryActive, true);
  assert.equal(budget.state, 'summary');
  assert.equal(budget.summaryCoveredCount, 4);
  assert.equal(budget.remainingCount, 3);
  assert.equal(budget.effectiveCount, 4);
  assert.equal(budget.estimatedChars, 3 + 50 + 100 + 100 + 30);
  assert.equal(budget.percent, 40);
  assert.equal(budget.totalTokens, 180);
});

test('未启用摘要或摘要无效时按全部对话消息计数，无 usage 时累计 Token 为 null', () => {
  const budget = calcContextBudget({
    messages: [
      msg(1, 'user', 'hello'),
      { id: 2, role: 'assistant', content: 'world', promptTokens: 0, completionTokens: 0 }
    ],
    contextSummary: '   ',
    summaryUpToMessageId: 2,
    maxMessages: 10,
    maxChars: 100
  });
  assert.equal(budget.summaryActive, false);
  assert.equal(budget.effectiveCount, 2);
  assert.equal(budget.estimatedChars, 10);
  assert.equal(budget.totalTokens, null);
  assert.equal(budget.summaryCoveredCount, 0);

  assert.equal(isSummaryActive('summary', 2), true);
  assert.equal(isSummaryActive('   ', 2), false);
  assert.equal(isSummaryActive('summary', 0), false);
  assert.equal(isSummaryActive('summary', null), false);
  assert.equal(isSummaryActive('summary', 1.5), false);
});

test('助手用量仅接受非负整数对且总量大于 0，格式化为紧凑 tok', () => {
  assert.deepEqual(resolveMessageUsage({ promptTokens: 820, completionTokens: 380 }), {
    promptTokens: 820,
    completionTokens: 380,
    total: 1200
  });
  assert.deepEqual(resolveMessageUsage({ promptTokens: 0, completionTokens: 12 }), {
    promptTokens: 0,
    completionTokens: 12,
    total: 12
  });
  for (const invalid of [
    {},
    { promptTokens: 0, completionTokens: 0 },
    { promptTokens: -1, completionTokens: 2 },
    { promptTokens: 1.5, completionTokens: 2 },
    { promptTokens: '10', completionTokens: 2 },
    { promptTokens: null, completionTokens: 2 },
    { promptTokens: Number.NaN, completionTokens: 2 }
  ]) {
    assert.equal(
      resolveMessageUsage(invalid as { promptTokens?: number | null; completionTokens?: number | null }),
      null
    );
  }

  assert.equal(formatTokenTotal(1200), '1.2k tok');
  assert.equal(formatTokenTotal(640), '640 tok');
  assert.equal(formatTokenTotal(1000), '1k tok');
  assert.equal(formatTokenTotal(3800), '3.8k tok');
  assert.equal(formatTokenSplit(820, 380), '输入 820 tok · 输出 380 tok');
  assert.equal(formatCompactNumber(17900), '17.9k');
  assert.equal(formatCompactNumber(64000), '64k');
  assert.equal(formatCompactNumber(0), '0');
});

test('压缩计划与后端规则一致：至少 6 条、保留最近 4 条、锚点倒序第五条并支持增量', () => {
  const five = [1, 2, 3, 4, 5].map((id) => msg(id, id % 2 ? 'user' : 'assistant', `m${id}`));
  const cannot = resolveCompressPlan(five, null);
  assert.equal(cannot.canCompress, false);
  assert.match(cannot.reason, /不足 6 条/);
  assert.equal(cannot.newAnchorId, null);

  const six = [1, 2, 3, 4, 5, 6].map((id) => msg(id, id % 2 ? 'user' : 'assistant', `m${id}`));
  const first = resolveCompressPlan(six, null);
  assert.equal(first.canCompress, true);
  assert.equal(first.newAnchorId, 2);
  assert.equal(first.coveredCount, 2);
  assert.equal(first.newCount, 2);
  assert.equal(first.keepCount, 4);

  const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((id) => msg(id, id % 2 ? 'user' : 'assistant', `m${id}`));
  const incremental = resolveCompressPlan(ten, 4);
  assert.equal(incremental.canCompress, true);
  assert.equal(incremental.newAnchorId, 6);
  assert.equal(incremental.coveredCount, 6);
  assert.equal(incremental.newCount, 2);
  assert.equal(incremental.keepCount, 4);

  const covered = resolveCompressPlan(ten, 6);
  assert.equal(covered.canCompress, false);
  assert.match(covered.reason, /已覆盖最新范围/);

  // 未落库消息不参与后端已保存消息的数量和锚点计算，已保存消息按 id 排序
  const mixed = [msg(undefined, 'user', 'draft'), ...six].sort((a, b) => (b.id ?? 999) - (a.id ?? 999));
  const sorted = resolveCompressPlan(mixed, null);
  assert.equal(sorted.canCompress, true);
  assert.equal(sorted.newAnchorId, 2);
  assert.equal(sorted.coveredCount, 2);
  assert.equal(sorted.keepCount, 4);
});

test('摘要草稿按字符（码点）计数并校验 4,000 字上限与修改状态', () => {
  assert.equal(countSummaryChars('你好😀'), 3);
  assert.equal(SUMMARY_MAX_CHARS, 4000);
  const exact = resolveSummaryDraftState('字'.repeat(4000), '');
  assert.equal(exact.count, 4000);
  assert.equal(exact.overLimit, false);
  assert.equal(exact.dirty, true);
  const over = resolveSummaryDraftState('字'.repeat(4001), '');
  assert.equal(over.count, 4001);
  assert.equal(over.overLimit, true);
  const unchanged = resolveSummaryDraftState('  已有摘要  ', '已有摘要');
  assert.equal(unchanged.trimmed, '已有摘要');
  assert.equal(unchanged.dirty, false);
  assert.equal(resolveSummaryDraftState('   ', '已有摘要').trimmed, '');
  assert.equal(resolveSummaryDraftState('', '已有摘要').dirty, true);
});

test('流式/空会话/未修改/超限与无锚点场景下摘要控制态给出准确禁用与原因', () => {
  const six = [1, 2, 3, 4, 5, 6].map((id) => msg(id, id % 2 ? 'user' : 'assistant', `m${id}`));
  const plan = resolveCompressPlan(six, null);
  const unchanged = resolveSummaryDraftState('已有摘要', '已有摘要');
  const changed = resolveSummaryDraftState('新的摘要', '已有摘要');
  const over = resolveSummaryDraftState('字'.repeat(4001), '已有摘要');

  const streamingState = resolveSummaryControlState({
    sessionId: 's1',
    streaming: true,
    compressing: false,
    saving: false,
    clearing: false,
    hasSummary: true,
    draftState: changed,
    plan
  });
  assert.equal(streamingState.editDisabled, true);
  assert.equal(streamingState.saveDisabled, true);
  assert.equal(streamingState.clearDisabled, true);
  assert.equal(streamingState.compressDisabled, true);
  assert.match(streamingState.editDisabledReason, /正在生成回复/);
  assert.match(streamingState.compressDisabledReason, /正在生成回复/);

  const draftState = resolveSummaryControlState({
    sessionId: null,
    streaming: false,
    compressing: false,
    saving: false,
    clearing: false,
    hasSummary: false,
    draftState: changed,
    plan
  });
  assert.equal(draftState.editDisabled, true);
  assert.match(draftState.editDisabledReason, /尚未生成/);
  assert.equal(draftState.compressDisabled, true);
  assert.match(draftState.compressDisabledReason, /创建会话/);

  const unchangedState = resolveSummaryControlState({
    sessionId: 's1',
    streaming: false,
    compressing: false,
    saving: false,
    clearing: false,
    hasSummary: true,
    draftState: unchanged,
    plan
  });
  assert.equal(unchangedState.editDisabled, false);
  assert.equal(unchangedState.clearDisabled, false);
  assert.equal(unchangedState.compressDisabled, false);
  assert.equal(unchangedState.saveDisabled, true);
  assert.match(unchangedState.saveDisabledReason, /未修改/);

  const changedState = resolveSummaryControlState({
    sessionId: 's1',
    streaming: false,
    compressing: false,
    saving: false,
    clearing: false,
    hasSummary: true,
    draftState: changed,
    plan
  });
  assert.equal(changedState.saveDisabled, false);

  const overState = resolveSummaryControlState({
    sessionId: 's1',
    streaming: false,
    compressing: false,
    saving: false,
    clearing: false,
    hasSummary: true,
    draftState: over,
    plan
  });
  assert.equal(overState.saveDisabled, true);
  assert.match(overState.saveDisabledReason, /4,000/);

  const emptyDraftState = resolveSummaryControlState({
    sessionId: 's1',
    streaming: false,
    compressing: false,
    saving: false,
    clearing: false,
    hasSummary: true,
    draftState: resolveSummaryDraftState('   ', '已有摘要'),
    plan
  });
  assert.equal(emptyDraftState.saveDisabled, true);
  assert.match(emptyDraftState.saveDisabledReason, /不能为空/);
});
