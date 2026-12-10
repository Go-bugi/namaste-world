import { create } from 'zustand';
import type { Level } from '@renderer/shared/lib/level';

type LevelState = {
  readonly level: Level;
  readonly setLevel: (level: Level) => void;
};

/** 캐릭터 레벨. 3D 장면이 레벨에 맞는 책상을 그린다. 레벨 시스템이 생기기 전에는 임시 버튼이 바꾼다. */
export const useLevelStore = create<LevelState>()((set) => ({
  level: 1,
  setLevel: (level) => set({ level }),
}));
