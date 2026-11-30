import { describe, expect, it } from 'vitest';
import { wallPieces, type Box } from './wallPieces';

const area = (boxes: readonly Box[]): number =>
  boxes.reduce((sum, b) => sum + b.width * b.height, 0);

describe('wallPieces', () => {
  it('구멍이 없으면 벽 한 장이다', () => {
    expect(wallPieces(2, 1.5)).toEqual([{ x: 0, y: 0.75, width: 2, height: 1.5 }]);
  });

  it('구멍이 있으면 구멍 둘레 네 조각이 되고, 넓이는 벽에서 구멍을 뺀 만큼이다', () => {
    const pieces = wallPieces(2, 1.5, { centerX: 0.3, bottom: 0.5, width: 0.6, height: 0.4 });
    expect(pieces).toHaveLength(4);
    expect(area(pieces)).toBeCloseTo(2 * 1.5 - 0.6 * 0.4);
  });

  it('조각은 구멍과 겹치지 않는다', () => {
    const hole = { centerX: -0.2, bottom: 0.4, width: 0.5, height: 0.5 };
    const overlaps = (b: Box): boolean =>
      Math.abs(b.x - hole.centerX) * 2 < b.width + hole.width - 1e-9 &&
      Math.abs(b.y - (hole.bottom + hole.height / 2)) * 2 < b.height + hole.height - 1e-9;
    expect(wallPieces(2, 1.5, hole).some(overlaps)).toBe(false);
  });
});
