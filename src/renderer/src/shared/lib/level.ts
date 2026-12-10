/** 캐릭터 레벨. 레벨이 오르면 책상이 바뀐다. */
export const LEVELS = [1, 2, 3, 4, 5] as const;

export type Level = (typeof LEVELS)[number];
