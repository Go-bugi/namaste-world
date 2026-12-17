/** 캐릭터 레벨. 레벨이 오르면 책상이 바뀐다. */
export const LEVELS = [1, 2, 3, 4, 5] as const;

export type Level = (typeof LEVELS)[number];

const MIN_LEVEL: Level = 1;
const MAX_LEVEL: Level = 5;

/** 레벨 시스템이 숫자로 보낸 레벨을 Level로 바꾼다. 범위 밖이면 가까운 끝으로 맞추고, 숫자가 아니면 1로 본다. */
export function toLevel(n: number): Level {
  if (Number.isNaN(n)) return MIN_LEVEL;
  const clamped = Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.floor(n)));
  return LEVELS.find((level) => level === clamped) ?? MIN_LEVEL;
}

/** 화면에 그릴 레벨. 임시 버튼으로 고른 미리 보기가 있으면 그것을, 없으면 시스템 레벨을, 아직 모르면 1을 쓴다. */
export function shownLevel(level: Level | undefined, preview: Level | undefined): Level {
  return preview ?? level ?? MIN_LEVEL;
}
