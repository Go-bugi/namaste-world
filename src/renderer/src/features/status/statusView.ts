import { agentLabel } from '@renderer/shared/lib/agentLabels';
import type { AgentKind } from '@renderer/types/bindings/AgentKind';
import type { AgentUsage } from '@renderer/types/bindings/AgentUsage';
import type { LevelProgress } from '@renderer/types/bindings/LevelProgress';
import type { UsageStatus } from '@renderer/types/bindings/UsageStatus';

/** 레벨과 경험치 표시. nextLabel은 다음 레벨 기준값(예: '500')이고 Lv5면 '최고 레벨'이다. */
export type LevelView = {
  readonly level: string;
  readonly xp: string;
  readonly nextLabel: string;
  readonly isMax: boolean;
  readonly percent: number;
};

/** 에이전트 하나의 토큰 표시. note는 누적이 0보다 크고 읽지 못한 기록이 있을 때 '일부 집계 안 됨'이다. */
export type UsageRow = {
  readonly agent: AgentKind;
  readonly label: string;
  readonly today: string;
  readonly total: string;
  readonly note?: string;
};

/** 토큰 표시. today와 total은 모든 에이전트의 합계다. */
export type UsageView = {
  readonly today: string;
  readonly total: string;
  readonly rows: readonly UsageRow[];
};

const NOT_COUNTED = '집계 안 됨';
const PARTLY_COUNTED = '일부 집계 안 됨';
const MAX_LEVEL = '최고 레벨';

/** 세 자리마다 쉼표를 넣는다. */
export function formatCount(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+$)/g, ',');
}

/** 레벨과 경험치를 화면에 보일 글자로 바꾼다. */
export function levelView(progress: LevelProgress): LevelView {
  const { level, xp, nextXp, percent } = progress;
  return {
    level: `Lv${level}`,
    xp: formatCount(xp),
    nextLabel: nextXp === undefined ? MAX_LEVEL : formatCount(nextXp),
    isMax: nextXp === undefined,
    percent,
  };
}

/** 하나도 세지 못한 에이전트인지. */
const isNotCounted = (usage: AgentUsage): boolean => usage.hasUncounted && usage.total === 0;

function usageRow(usage: AgentUsage): UsageRow {
  const { agent, today, total, hasUncounted } = usage;
  const label = agentLabel(agent);
  if (isNotCounted(usage)) return { agent, label, today: NOT_COUNTED, total: NOT_COUNTED };
  return {
    agent,
    label,
    today: formatCount(today),
    total: formatCount(total),
    ...(hasUncounted ? { note: PARTLY_COUNTED } : {}),
  };
}

/**
 * 누적이 0이고 읽지 못한 기록이 있는 에이전트는 today와 total이 모두 '집계 안 됨'이다.
 * 모든 에이전트가 그러면 전체 합계도 '집계 안 됨'이다.
 */
export function usageView(usage: UsageStatus): UsageView {
  const rows = usage.agents.map(usageRow);
  if (usage.agents.every(isNotCounted)) return { today: NOT_COUNTED, total: NOT_COUNTED, rows };
  const sum = (pick: (usage: AgentUsage) => number): string =>
    formatCount(usage.agents.reduce((acc, item) => acc + pick(item), 0));
  return { today: sum((item) => item.today), total: sum((item) => item.total), rows };
}

/** 고른 모델의 표시. 저장한 값을 그대로 쓰고 'default'만 '기본 모델'로 바꾼다. */
export function modelLabel(model: string): string {
  return model === 'default' ? '기본 모델' : model;
}
