import { useEffect } from 'react';
import { api } from '@renderer/api';
import { useActivityStore } from '@renderer/stores/activityStore';

/** 끝 신호 없이 멈춘 세션을 찾는 간격. */
const EXPIRE_INTERVAL_MS = 30_000;

/** 훅 이벤트를 구독해 작업 상태 store에 넣고, 오래 신호가 없는 세션을 주기적으로 끝낸다. */
export function useHookActivity(): void {
  const receive = useActivityStore((s) => s.receive);
  const expire = useActivityStore((s) => s.expire);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    void api
      .onHookEvent(receive)
      .map((fn) => {
        // 구독이 끝나기 전에 정리되면 받은 해제 함수를 바로 부른다
        if (cancelled) fn();
        else unlisten = fn;
      })
      .mapErr((e) => console.error('훅 이벤트 구독 실패', e));

    const timer = setInterval(() => expire(Date.now()), EXPIRE_INTERVAL_MS);
    return () => {
      cancelled = true;
      unlisten?.();
      clearInterval(timer);
    };
  }, [receive, expire]);
}
