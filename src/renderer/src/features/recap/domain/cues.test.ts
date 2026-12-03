import { describe, expect, it } from 'vitest';
import {
  LINE_HOLD_MS,
  SEGMENT_GAP_MS,
  SPOKEN_CHAR_MS,
  estimateSeconds,
  formatDuration,
  pauseAfter,
  toCues,
} from './cues';
import type { RecapScript } from './script';

const script: RecapScript = {
  questions: 1,
  segments: [
    { kind: 'intro', lines: ['가', '나'] },
    { kind: 'topic', title: '주제', lines: ['다'] },
    { kind: 'outro', lines: [] },
  ],
};

describe('toCues', () => {
  it('segment 순서대로 줄을 펼치고 제목을 붙인다', () => {
    expect(toCues(script)).toEqual([
      { segment: 0, text: '가' },
      { segment: 0, text: '나' },
      { segment: 1, text: '다', title: '주제' },
    ]);
  });
});

describe('pauseAfter', () => {
  const cues = toCues(script);

  it('같은 segment 안에서는 기본 시간만 쉰다', () => {
    expect(pauseAfter(cues, 0)).toBe(LINE_HOLD_MS);
  });

  it('segment가 바뀌면 더 쉰다', () => {
    expect(pauseAfter(cues, 1)).toBe(LINE_HOLD_MS + SEGMENT_GAP_MS);
  });

  it('마지막 줄도 기본 시간은 남겨 둔다', () => {
    expect(pauseAfter(cues, 2)).toBe(LINE_HOLD_MS);
  });
});

describe('estimateSeconds', () => {
  it('글자 수와 쉬는 시간으로 길이를 어림한다', () => {
    // 글자 3개 + 쉬는 시간 1100 + 1500 + 1100
    expect(estimateSeconds(script)).toBe(
      Math.round((3 * SPOKEN_CHAR_MS + 1100 + 1500 + 1100) / 1000),
    );
  });
});

describe('formatDuration', () => {
  it('m:ss로 쓴다', () => {
    expect(formatDuration(5)).toBe('0:05');
    expect(formatDuration(75)).toBe('1:15');
    expect(formatDuration(-3)).toBe('0:00');
  });
});
