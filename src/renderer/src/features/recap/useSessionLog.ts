import { useCallback, useEffect, useState } from 'react';
import { api } from '@renderer/api';
import { closePeriod, emptyLog, recordEvent, type SessionLog } from './domain/sessions';

/**
 * 훅 이벤트에서 기간 안에 활동한 세션을 모은다. 앱을 켠 때부터, 퇴근이나 출근 뒤로는 그때부터 센다.
 * 세션 정보는 메모리에만 두므로 앱을 끄면 사라진다(FR-RECAP-017).
 */
export function useSessionLog(): {
  readonly log: SessionLog;
  readonly close: (until: number) => void;
} {
  const [log, setLog] = useState<SessionLog>(() => emptyLog(Date.now()));

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void api
      .onHookEvent((event) => setLog((current) => recordEvent(current, event)))
      .map((stop) => {
        // 구독이 끝나기 전에 언마운트됐으면 바로 끊는다
        if (disposed) stop();
        else unlisten = stop;
      })
      .mapErr((e) => console.error('훅 이벤트 구독 실패', e));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const close = useCallback(
    (until: number) => setLog((current) => closePeriod(current, until)),
    [],
  );
  return { log, close };
}
