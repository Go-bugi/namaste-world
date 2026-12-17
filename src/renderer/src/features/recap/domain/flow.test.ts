import { describe, expect, it } from 'vitest';
import { initialRecapState, recapReducer, type RecapState } from './flow';
import type { RecapScript } from './script';

const video: RecapScript = { questions: 1, segments: [{ kind: 'intro', lines: ['hi'] }] };

describe('recapReducer', () => {
  it('퇴근 → 요약 → 썸네일 → 시청 → 영상 닫기 → 출근 순서로 돈다', () => {
    const loading = recapReducer(initialRecapState, { type: 'requested', requestId: 1 });
    const ready = recapReducer(loading, { type: 'scripted', requestId: 1, video });
    expect(ready).toEqual({ kind: 'ready', video });
    const watching = recapReducer(ready, { type: 'watched' });
    expect(watching).toEqual({ kind: 'watching' });
    const off = recapReducer(watching, { type: 'videoClosed' });
    expect(off).toEqual({ kind: 'off' });
    expect(recapReducer(off, { type: 'clockedIn' })).toEqual({ kind: 'working' });
  });

  it('영상을 보는 중에는 출근할 수 없다', () => {
    const watching: RecapState = { kind: 'watching' };
    expect(recapReducer(watching, { type: 'clockedIn' })).toBe(watching);
  });

  it('보고 있지 않을 때 영상 창이 닫혀도 바뀌지 않는다', () => {
    expect(recapReducer(initialRecapState, { type: 'videoClosed' })).toBe(initialRecapState);
    const ready: RecapState = { kind: 'ready', video };
    expect(recapReducer(ready, { type: 'videoClosed' })).toBe(ready);
  });

  it('퇴근한 뒤에는 다시 출근하기 전까지 퇴근할 수 없다', () => {
    const off: RecapState = { kind: 'off' };
    expect(recapReducer(off, { type: 'requested', requestId: 2 })).toBe(off);
  });

  it('취소하면 출근 상태로 돌아가고 늦게 온 대본은 버린다', () => {
    const loading = recapReducer(initialRecapState, { type: 'requested', requestId: 1 });
    const cancelled = recapReducer(loading, { type: 'cancelled' });
    expect(cancelled).toEqual({ kind: 'working' });
    expect(recapReducer(cancelled, { type: 'scripted', requestId: 1, video })).toBe(cancelled);
  });

  it('지난 요청의 대본은 버린다', () => {
    const loading: RecapState = { kind: 'loading', requestId: 2 };
    expect(recapReducer(loading, { type: 'scripted', requestId: 1, video })).toBe(loading);
  });
});

describe('recapReducer 요구사항', () => {
  it('FR-RECAP-008 시나리오 1: 퇴근을 누르고 취소한 뒤 요약이 늦게 도착해도 출근 중 그대로이고 다시 퇴근할 수 있다', () => {
    const loading = recapReducer(initialRecapState, { type: 'requested', requestId: 1 });
    const cancelled = recapReducer(loading, { type: 'cancelled' });
    const late = recapReducer(cancelled, { type: 'scripted', requestId: 1, video });
    expect(late).toEqual({ kind: 'working' });
    expect(recapReducer(late, { type: 'requested', requestId: 2 })).toEqual({
      kind: 'loading',
      requestId: 2,
    });
  });

  it('FR-RECAP-015 시나리오 1: 영상 창을 닫으면 출근 버튼 상태가 된다', () => {
    expect(recapReducer({ kind: 'watching' }, { type: 'videoClosed' })).toEqual({ kind: 'off' });
  });

  it('FR-RECAP-016: 출근 버튼을 누르면 출근 중으로 돌아간다', () => {
    expect(recapReducer({ kind: 'off' }, { type: 'clockedIn' })).toEqual({ kind: 'working' });
  });
});
