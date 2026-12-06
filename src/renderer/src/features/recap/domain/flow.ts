import type { RecapScript } from './script';

/**
 * 출근부터 퇴근, 영상 보기, 다시 출근까지의 흐름.
 * - working: 출근해 질문을 모으는 중. 퇴근 버튼을 보여 준다.
 * - loading: 퇴근을 눌러 요약을 기다리는 중.
 * - ready: 영상이 준비되어 썸네일을 보여 준다. 누르면 영상 창이 열린다.
 * - watching: 영상 창을 보는 중. 작은 창에는 아무것도 띄우지 않는다.
 * - off: 영상 창을 닫았다. 가운데에 출근 버튼을 크게 보여 준다. 출근하면 그때부터 다시 질문을 모은다.
 */
export type RecapState =
  | { readonly kind: 'working' }
  | { readonly kind: 'loading'; readonly requestId: number }
  | { readonly kind: 'ready'; readonly video: RecapScript }
  | { readonly kind: 'watching' }
  | { readonly kind: 'off' };

export type RecapEvent =
  | { readonly type: 'requested'; readonly requestId: number }
  | { readonly type: 'scripted'; readonly requestId: number; readonly video: RecapScript }
  | { readonly type: 'cancelled' }
  | { readonly type: 'watched' }
  | { readonly type: 'videoClosed' }
  | { readonly type: 'clockedIn' };

export const initialRecapState: RecapState = { kind: 'working' };

/** 흐름을 한 단계 진행한다. 지금 상태에서 일어날 수 없는 이벤트와 지난 요청의 결과는 버린다. */
export function recapReducer(state: RecapState, event: RecapEvent): RecapState {
  switch (event.type) {
    case 'requested':
      return state.kind === 'working' ? { kind: 'loading', requestId: event.requestId } : state;
    case 'scripted':
      return state.kind === 'loading' && state.requestId === event.requestId
        ? { kind: 'ready', video: event.video }
        : state;
    case 'cancelled':
      return state.kind === 'loading' ? { kind: 'working' } : state;
    case 'watched':
      return state.kind === 'ready' ? { kind: 'watching' } : state;
    case 'videoClosed':
      return state.kind === 'watching' ? { kind: 'off' } : state;
    case 'clockedIn':
      return state.kind === 'off' ? { kind: 'working' } : state;
  }
}
