import { create } from 'zustand';
import type { HookEvent } from '@renderer/types/bindings/HookEvent';
import { applyHookEvent, expireSessions, type ActiveSessions } from '@renderer/shared/lib/activity';

type ActivityState = {
  readonly sessions: ActiveSessions;
  /** 받은 훅 이벤트를 반영한다. */
  readonly receive: (event: HookEvent) => void;
  /** 오래 신호가 없는 세션을 끝낸다. */
  readonly expire: (now: number) => void;
};

/** 에이전트 세션의 작업 상태. 훅 구독이 채우고 3D 캐릭터가 읽는다. */
export const useActivityStore = create<ActivityState>()((set) => ({
  sessions: {},
  receive: (event) => set((s) => ({ sessions: applyHookEvent(s.sessions, event) })),
  expire: (now) => set((s) => ({ sessions: expireSessions(s.sessions, now) })),
}));
