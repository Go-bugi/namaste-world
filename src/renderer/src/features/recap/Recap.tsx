import { useEffect, useReducer, useRef } from 'react';
import { api } from '@renderer/api';
import type { RecapSummary } from '@renderer/types/bindings/RecapSummary';
import { initialRecapState, recapReducer } from './domain/flow';
import {
  RECAP_PERIOD_MS,
  activeSessions,
  pickSessions,
  recapStats,
  toRecapRequest,
} from './domain/sessions';
import { buildScript, type RecapFailure, type RecapScript } from './domain/script';
import RecapThumbnail from './RecapThumbnail';
import { useSessionLog } from './useSessionLog';

type Props = {
  /** 썸네일에 넣을 캐릭터 얼굴. */
  readonly thumbnailFace: React.ReactNode;
};

/**
 * 작은 창의 퇴근 흐름. 출근 중에는 퇴근 버튼(커서를 올렸을 때만 보임, D-09), 퇴근하면 요약을 기다린 뒤 썸네일,
 * 썸네일을 누르면 영상 창을 열고, 영상 창을 닫으면 가운데에 출근 버튼을 크게 보여 준다.
 * 출근하면 그때부터 다시 질문을 모은다. 다시 보기는 영상 창에서 한다.
 */
function Recap({ thumbnailFace }: Props): React.JSX.Element {
  const { log, close } = useSessionLog();
  const [state, dispatch] = useReducer(recapReducer, initialRecapState);
  const nextRequest = useRef(0);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void api
      .onRecapClosed(() => dispatch({ type: 'videoClosed' }))
      .map((stop) => {
        // 구독이 끝나기 전에 언마운트됐으면 바로 끊는다
        if (disposed) stop();
        else unlisten = stop;
      })
      .mapErr((e) => console.error('영상 창 이벤트 구독 실패', e));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const leaveWork = (): void => {
    const now = Date.now();
    const sessions = activeSessions(log, now);
    const stats = recapStats(sessions);
    const picked = pickSessions(sessions);
    const requestId = (nextRequest.current += 1);
    dispatch({ type: 'requested', requestId });
    const scripted = (summary?: RecapSummary, failure?: RecapFailure): void => {
      // 취소했거나 새 요청이 시작된 뒤에 온 결과는 모은 세션을 비우지 않고 버린다
      if (nextRequest.current !== requestId) return;
      close(now);
      dispatch({
        type: 'scripted',
        requestId,
        video: buildScript(stats, picked, summary, failure),
      });
    };
    // 질문이 없으면 요약을 실행하지 않는다(FR-RECAP-007)
    if (stats.total === 0) {
      scripted();
      return;
    }
    // 대화 기록도 7일 안만 읽는다(D-07)
    const since = Math.max(log.since, now - RECAP_PERIOD_MS);
    void api.createRecap(toRecapRequest(picked, since, now)).match(
      (summary) => scripted(summary),
      (error) => {
        console.warn('하루 정리 요약 실패', error);
        scripted(undefined, error);
      },
    );
  };

  const cancel = (): void => {
    nextRequest.current += 1;
    dispatch({ type: 'cancelled' });
  };

  const watch = (video: RecapScript): void => {
    dispatch({ type: 'watched' });
    void api.openRecapVideo(video).mapErr((e) => {
      // 영상 창이 열리지 않으면 닫힌 것과 같이 출근 버튼으로 넘어간다
      console.error('영상 창을 열지 못했습니다', e);
      dispatch({ type: 'videoClosed' });
    });
  };

  const clockIn = (): void => {
    // 퇴근한 동안 들어온 질문은 버리고 지금부터 다시 센다
    close(Date.now());
    dispatch({ type: 'clockedIn' });
  };

  switch (state.kind) {
    case 'working':
      return (
        <div className="recap-controls" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="recap-button is-primary"
            onClick={leaveWork}
            title="퇴근하고 하루 정리 보기"
          >
            퇴근
          </button>
        </div>
      );
    case 'loading':
      return (
        <div className="recap-overlay" onPointerDown={(e) => e.stopPropagation()}>
          <div className="recap-caption">
            <div className="recap-subtitle">오늘 한 일을 영상으로 만드는 중이에요…</div>
            <button type="button" className="recap-text-button" onClick={cancel}>
              취소
            </button>
          </div>
        </div>
      );
    case 'ready':
      return (
        <RecapThumbnail
          video={state.video}
          face={thumbnailFace}
          onOpen={() => watch(state.video)}
        />
      );
    case 'watching':
      return <></>;
    case 'off':
      return (
        <div className="recap-clock-in" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="recap-clock-in-button"
            onClick={clockIn}
            title="출근하고 다시 질문 모으기"
          >
            출근
          </button>
        </div>
      );
  }
}

export default Recap;
