import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import { LEVELS, shownLevel, toLevel } from './level';

describe('toLevel', () => {
  it.each(LEVELS)('1~5는 그대로 둔다 (%i)', (level) => {
    expect(toLevel(level)).toBe(level);
  });

  it('범위를 벗어나면 가까운 끝 레벨로 맞춘다', () => {
    expect(toLevel(0)).toBe(1);
    expect(toLevel(-3)).toBe(1);
    expect(toLevel(6)).toBe(5);
    expect(toLevel(100)).toBe(5);
  });

  it('소수는 내림한다', () => {
    expect(toLevel(2.9)).toBe(2);
  });

  test.prop([fc.double({ noNaN: false })])('어떤 수를 넣어도 LEVELS 안의 값이 나온다', (n) => {
    expect(LEVELS).toContain(toLevel(n));
  });
});

describe('shownLevel', () => {
  it('미리 보기 레벨이 있으면 그 레벨을 그린다', () => {
    expect(shownLevel(2, 4)).toBe(4);
    expect(shownLevel(undefined, 3)).toBe(3);
  });

  it('미리 보기가 없으면 시스템 레벨을 그린다', () => {
    expect(shownLevel(3, undefined)).toBe(3);
  });

  it('둘 다 없으면 레벨 1을 그린다', () => {
    expect(shownLevel(undefined, undefined)).toBe(1);
  });
});
