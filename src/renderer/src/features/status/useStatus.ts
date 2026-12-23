import { okAsync, type ResultAsync } from 'neverthrow';
import { useEffect, useState } from 'react';
import { api, type IpcError } from '@renderer/api';
import type { LevelProgress } from '@renderer/types/bindings/LevelProgress';
import type { Selection } from '@renderer/types/bindings/Selection';
import type { UsageStatus } from '@renderer/types/bindings/UsageStatus';

/** 처음 값을 묻고, 바뀔 때마다 새 값으로 바꾼다. 받기 전에는 undefined다. subscribe와 load는 바뀌지 않는 함수여야 한다. */
function useLatest<T>(
  subscribe: (handler: (value: T) => void) => ResultAsync<() => void, IpcError>,
  load: () => ResultAsync<T, IpcError>,
): T | undefined {
  const [value, setValue] = useState<T>();

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    let received = false;

    // 처음 값을 묻는 사이에 바뀐 값을 놓치지 않도록 구독을 먼저 건다
    void subscribe((next) => {
      received = true;
      if (!cancelled) setValue(() => next);
    })
      .map((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .orElse((e) => {
        // 구독에 실패해도 처음 값은 보여 준다
        console.error('상태 구독 실패', e);
        return okAsync(undefined);
      })
      .andThen(load)
      .map((first) => {
        // 구독으로 이미 받은 값이 있으면 그 값이 더 새롭다
        if (!cancelled && !received) setValue(() => first);
      })
      .mapErr((e) => console.error('상태 조회 실패', e));

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [subscribe, load]);

  return value;
}

/** 상태 탭에 보일 값. 아직 받지 못한 값은 undefined다. */
export type Status = {
  readonly level: LevelProgress | undefined;
  readonly usage: UsageStatus | undefined;
  readonly selection: Selection | undefined;
};

/** 레벨과 경험치, 토큰 사용량, 고른 에이전트와 모델을 받고 바뀌면 갱신한다. */
export function useStatus(): Status {
  const level = useLatest(api.onLevelProgress, api.getLevelProgress);
  const usage = useLatest(api.onUsageChanged, api.getUsageStatus);
  const [selection, setSelection] = useState<Selection>();

  // 값을 새로 보관하면 이 창이 닫히므로 처음 한 번만 읽는다
  useEffect(() => {
    let cancelled = false;
    void api.getSavedSelection().match(
      (saved) => {
        if (!cancelled) setSelection(saved);
      },
      (e) => console.error('고른 에이전트 조회 실패', e),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return { level, usage, selection };
}
