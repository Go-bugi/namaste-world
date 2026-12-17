import { create } from 'zustand';

type RecapStageState = {
  /** 자막을 읽는 중이다. 영상 창의 캐릭터가 고개를 까딱인다. */
  readonly talking: boolean;
  readonly setTalking: (talking: boolean) => void;
};

/** 영상 창에서 자막 재생(Canvas 밖)과 3D 캐릭터가 함께 쓰는 연출 상태. */
export const useRecapStageStore = create<RecapStageState>()((set) => ({
  talking: false,
  setTalking: (talking) => set({ talking }),
}));
