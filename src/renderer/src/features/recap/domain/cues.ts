import type { RecapScript } from './script';

/** 자막 한 줄. 대본의 segment를 펼친 것이다. */
export type Cue = {
  /** 이 줄이 속한 segment의 위치. */
  readonly segment: number;
  readonly title?: string;
  readonly text: string;
};

/** 한 줄을 다 읽은 뒤 화면에 남겨 두는 시간. */
export const LINE_HOLD_MS = 1100;
/** segment가 바뀔 때 더 쉬는 시간. */
export const SEGMENT_GAP_MS = 400;
/** 목소리를 쓸 수 없을 때 글자 하나를 찍는 간격. */
export const SILENT_CHAR_MS = 70;

/** 대본을 차례로 보여 줄 자막 줄로 펼친다. */
export const toCues = (script: RecapScript): readonly Cue[] =>
  script.segments.reduce<Cue[]>(
    (cues, segment, index) => [
      ...cues,
      ...segment.lines.map((text) => ({
        segment: index,
        text,
        ...(segment.title === undefined ? {} : { title: segment.title }),
      })),
    ],
    [],
  );

/** `index`번째 줄을 다 읽은 뒤 다음 줄까지 쉬는 시간. 다음 줄이 다른 segment면 더 쉰다. 마지막 줄도 잠깐 남겨 둔다. */
export function pauseAfter(cues: readonly Cue[], index: number): number {
  const current = cues[index];
  const next = cues[index + 1];
  const segmentChanges =
    current !== undefined && next !== undefined && next.segment !== current.segment;
  return LINE_HOLD_MS + (segmentChanges ? SEGMENT_GAP_MS : 0);
}

/**
 * 목소리로 글자 하나를 읽는 데 드는 시간. 한국어 샘플, 빠르기 4.0에서 공백과 문장 부호 쉼을 포함해 잰 값(65~82ms)을 올려 잡았다.
 * 썸네일의 영상 길이 표시와 영상 길이 상한(SC-RECAP-002) 계산에 쓴다.
 */
export const SPOKEN_CHAR_MS = 85;

/** 영상 길이 추정치(초). 글자 수와 줄 사이 쉬는 시간으로 센다. */
export function estimateSeconds(script: RecapScript): number {
  const cues = toCues(script);
  const ms = cues.reduce(
    (sum, cue, index) =>
      sum + Array.from(cue.text).length * SPOKEN_CHAR_MS + pauseAfter(cues, index),
    0,
  );
  return Math.round(ms / 1000);
}

/** 초를 `m:ss`로 쓴다. */
export function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const rest = whole % 60;
  return `${Math.floor(whole / 60)}:${rest < 10 ? '0' : ''}${rest}`;
}
