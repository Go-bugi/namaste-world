import { create } from 'zustand';
import { shownLevel, toLevel, type Level } from '@renderer/shared/lib/level';

type LevelState = {
  /** 레벨 시스템(Rust)이 알려 준 레벨. 처음 값을 받기 전에는 undefined다. */
  readonly level: Level | undefined;
  /** 개발용 임시 버튼으로 고른 레벨. 고르지 않았으면 undefined라 시스템 레벨을 그린다. */
  readonly preview: Level | undefined;
  /** 레벨 시스템이 보낸 레벨(1~5)을 반영한다. */
  readonly receive: (level: number) => void;
  /** 미리 볼 레벨을 고른다. undefined면 시스템 레벨로 돌아간다. */
  readonly setPreview: (preview: Level | undefined) => void;
};

/** 캐릭터 레벨. 레벨 구독이 채우고, 레벨 표시와 3D 장면(레벨에 맞는 책상)이 읽는다. */
export const useLevelStore = create<LevelState>()((set) => ({
  level: undefined,
  preview: undefined,
  receive: (level) => set({ level: toLevel(level) }),
  setPreview: (preview) => set({ preview }),
}));

/** 장면에 그릴 레벨을 고르는 selector. */
export const selectShownLevel = (s: LevelState): Level => shownLevel(s.level, s.preview);
