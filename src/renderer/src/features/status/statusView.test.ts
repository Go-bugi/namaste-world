import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import type { AgentUsage } from '@renderer/types/bindings/AgentUsage';
import { formatCount, levelView, modelLabel, usageView } from './statusView';

const claude = (usage: Partial<AgentUsage>): AgentUsage => ({
  agent: 'claude',
  today: 0,
  total: 0,
  hasUncounted: false,
  ...usage,
});

const codex = (usage: Partial<AgentUsage>): AgentUsage => ({ ...claude(usage), agent: 'codex' });

describe('formatCount', () => {
  it('FR-STATUS-005: 세 자리마다 쉼표를 넣는다', () => {
    expect([0, 999, 1000, 15500, 1234567].map(formatCount)).toEqual([
      '0',
      '999',
      '1,000',
      '15,500',
      '1,234,567',
    ]);
  });

  test.prop([fc.maxSafeNat()])('FR-STATUS-005: 쉼표를 빼면 원래 수다', (n) => {
    const text = formatCount(n);
    expect(text).toMatch(/^\d{1,3}(,\d{3})*$/);
    expect(Number(text.split(',').join(''))).toBe(n);
  });
});

describe('levelView', () => {
  it('FR-STATUS-004 시나리오 1: 레벨 중간이면 다음 기준값과 진행 정도를 보여 준다', () => {
    expect(levelView({ level: 2, xp: 290, nextXp: 500, percent: 50 })).toEqual({
      level: 'Lv2',
      xp: '290',
      nextLabel: '500',
      isMax: false,
      percent: 50,
    });
  });

  it('FR-STATUS-004 시나리오 2: 레벨이 오르기 직전이면 79와 80을 보여 준다', () => {
    expect(levelView({ level: 1, xp: 79, nextXp: 80, percent: 99 })).toEqual({
      level: 'Lv1',
      xp: '79',
      nextLabel: '80',
      isMax: false,
      percent: 99,
    });
  });

  it('FR-STATUS-004 시나리오 3: 경험치가 없으면 0과 0%를 보여 준다', () => {
    expect(levelView({ level: 1, xp: 0, nextXp: 80, percent: 0 })).toEqual({
      level: 'Lv1',
      xp: '0',
      nextLabel: '80',
      isMax: false,
      percent: 0,
    });
  });

  it('FR-STATUS-004 시나리오 4: Lv5면 다음 기준값 대신 최고 레벨을 보여 준다', () => {
    expect(levelView({ level: 5, xp: 20000, percent: 100 })).toEqual({
      level: 'Lv5',
      xp: '20,000',
      nextLabel: '최고 레벨',
      isMax: true,
      percent: 100,
    });
  });

  it('FR-STATUS-004: 다음 레벨 기준값에도 세 자리마다 쉼표를 넣는다', () => {
    expect(levelView({ level: 3, xp: 500, nextXp: 2000, percent: 0 }).nextLabel).toBe('2,000');
    expect(levelView({ level: 4, xp: 2000, nextXp: 7700, percent: 0 }).nextLabel).toBe('7,700');
  });
});

describe('usageView', () => {
  it('FR-STATUS-005 시나리오 1: 전체 합계와 에이전트별 값을 보여 준다', () => {
    const view = usageView({
      agents: [claude({ today: 12000, total: 50000 }), codex({ today: 3500, total: 4000 })],
    });
    // 12,000 + 3,500 = 15,500, 50,000 + 4,000 = 54,000
    expect(view).toEqual({
      today: '15,500',
      total: '54,000',
      rows: [
        { agent: 'claude', label: 'Claude Code', today: '12,000', total: '50,000' },
        { agent: 'codex', label: 'Codex', today: '3,500', total: '4,000' },
      ],
    });
  });

  it('FR-STATUS-005 시나리오 2: 쓴 토큰도 읽지 못한 기록도 없으면 모두 0이다', () => {
    expect(usageView({ agents: [claude({}), codex({})] })).toEqual({
      today: '0',
      total: '0',
      rows: [
        { agent: 'claude', label: 'Claude Code', today: '0', total: '0' },
        { agent: 'codex', label: 'Codex', today: '0', total: '0' },
      ],
    });
  });

  it('FR-STATUS-006 시나리오 1: 누적이 0이고 읽지 못했으면 숫자 대신 "집계 안 됨"이다', () => {
    const view = usageView({
      agents: [claude({ hasUncounted: true }), codex({ today: 3500, total: 4000 })],
    });
    expect(view.rows[0]).toEqual({
      agent: 'claude',
      label: 'Claude Code',
      today: '집계 안 됨',
      total: '집계 안 됨',
    });
    // 전체 합계는 집계한 Codex의 값만 더한다
    expect([view.today, view.total]).toEqual(['3,500', '4,000']);
  });

  it('FR-STATUS-006 시나리오 2: 일부만 읽었으면 숫자와 "일부 집계 안 됨"을 함께 보여 준다', () => {
    const view = usageView({
      agents: [claude({ today: 0, total: 8000, hasUncounted: true }), codex({})],
    });
    expect(view.rows).toEqual([
      {
        agent: 'claude',
        label: 'Claude Code',
        today: '0',
        total: '8,000',
        note: '일부 집계 안 됨',
      },
      { agent: 'codex', label: 'Codex', today: '0', total: '0' },
    ]);
    expect(view.total).toBe('8,000');
  });

  it('FR-STATUS-006: 모든 에이전트가 "집계 안 됨"이면 전체 합계도 "집계 안 됨"이다', () => {
    const view = usageView({
      agents: [claude({ hasUncounted: true }), codex({ hasUncounted: true })],
    });
    expect([view.today, view.total]).toEqual(['집계 안 됨', '집계 안 됨']);
  });

  it.each([
    {
      name: '한쪽이 쓰지 않아 0',
      agents: [claude({ hasUncounted: true }), codex({})],
      total: '0',
    },
    {
      name: '한쪽이 일부만 집계됨',
      agents: [claude({ hasUncounted: true }), codex({ total: 8000, hasUncounted: true })],
      total: '8,000',
    },
  ])('FR-STATUS-006: 숫자로 보이는 에이전트가 있으면 전체 합계도 숫자다 ($name)', (c) => {
    const view = usageView({ agents: c.agents });
    expect([view.today, view.total]).toEqual(['0', c.total]);
  });
});

describe('modelLabel', () => {
  it('FR-STATUS-007 시나리오 1: 저장한 모델 이름을 그대로 보여 준다', () => {
    expect(modelLabel('gpt-5.6-sol')).toBe('gpt-5.6-sol');
  });

  it('FR-STATUS-007: default는 기본 모델로 보여 준다', () => {
    expect(modelLabel('default')).toBe('기본 모델');
  });
});
