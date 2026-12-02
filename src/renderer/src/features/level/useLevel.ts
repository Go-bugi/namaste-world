import { okAsync } from 'neverthrow';
import { useEffect, useState } from 'react';
import { api } from '@renderer/api';

/** 지금 레벨(1~5). 처음 값을 받기 전에는 undefined다. 레벨이 바뀌면 바로 갱신한다. */
export function useLevel(): number | undefined {
  const [level, setLevel] = useState<number | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    // 처음 값을 묻는 사이에 바뀐 레벨을 놓치지 않도록 구독을 먼저 건다
    void api
      .onLevelChanged((status) => setLevel(status.level))
      .map((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .orElse((e) => {
        // 구독에 실패해도 처음 값은 보여 준다
        console.error('레벨 구독 실패', e);
        return okAsync(undefined);
      })
      .andThen(() => api.getLevelStatus())
      .map((status) => {
        // 구독으로 이미 받은 값이 있으면 그 값이 더 새롭다
        if (!cancelled) setLevel((current) => current ?? status.level);
      })
      .mapErr((e) => console.error('레벨 조회 실패', e));

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  return level;
}
