import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import {
  clampToBounds,
  headingTo,
  pickTarget,
  rotateByHeading,
  startCheering,
  startPaused,
  stepWander,
  turnToward,
  type Bounds,
  type Point,
  type WanderConfig,
  type WanderState,
} from './wander';

const BOUNDS: Bounds = { minX: -1, maxX: 2, minZ: -0.5, maxZ: 1.5 };

const CONFIG: WanderConfig = {
  bounds: BOUNDS,
  walkSpeed: 0.5,
  turnRate: 8,
  pauseSeconds: { min: 1, max: 3 },
  minDistance: 0.8,
  turnInPlaceAngle: Math.PI / 6,
};

const inBounds = (p: Point, b: Bounds = BOUNDS): boolean =>
  p.x >= b.minX - 1e-9 && p.x <= b.maxX + 1e-9 && p.z >= b.minZ - 1e-9 && p.z <= b.maxZ + 1e-9;

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);

/** 정해 둔 값을 차례로 돌려주는 난수. 끝나면 처음부터 다시 쓴다 */
const sequence = (values: readonly number[]): (() => number) => {
  let i = 0;
  return () => values[i++ % values.length] ?? 0;
};

const unit = fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true });
const point = fc.record({
  x: fc.double({ min: -5, max: 5, noNaN: true }),
  z: fc.double({ min: -5, max: 5, noNaN: true }),
});
/** -180°~180°를 1° 단위로 고르게 만든 라디안 각도 */
const degrees = fc.integer({ min: -180, max: 180 }).map((deg) => (deg * Math.PI) / 180);

describe('clampToBounds', () => {
  it('범위 안의 점은 그대로 둔다', () => {
    expect(clampToBounds({ x: 0.5, z: 0.5 }, BOUNDS)).toEqual({ x: 0.5, z: 0.5 });
  });

  it('범위 밖의 점은 가장 가까운 경계로 옮긴다', () => {
    expect(clampToBounds({ x: -3, z: 4 }, BOUNDS)).toEqual({ x: -1, z: 1.5 });
  });
});

describe('headingTo', () => {
  it('+z 쪽이 0이고 +x 쪽이 π/2다', () => {
    expect(headingTo({ x: 0, z: 0 }, { x: 0, z: 1 })).toBeCloseTo(0);
    expect(headingTo({ x: 0, z: 0 }, { x: 1, z: 0 })).toBeCloseTo(Math.PI / 2);
  });
});

describe('turnToward', () => {
  it('목표 방향 쪽으로 돌고 지나치지 않는다', () => {
    const next = turnToward(0, 1, 8, 0.016);
    expect(next).toBeGreaterThan(0);
    expect(next).toBeLessThan(1);
  });

  it('-π와 π 경계를 넘을 때는 짧은 쪽으로 돈다', () => {
    const next = turnToward(Math.PI - 0.1, -Math.PI + 0.1, 8, 0.016);
    expect(next).toBeGreaterThan(Math.PI - 0.1);
  });

  test.prop([
    fc.double({ min: -10, max: 10, noNaN: true }),
    fc.double({ min: -10, max: 10, noNaN: true }),
    fc.double({ min: 0, max: 5, noNaN: true }),
  ])('목표와의 각도 차이가 늘지 않는다', (heading, target, dt) => {
    const gap = (h: number): number =>
      Math.abs(Math.atan2(Math.sin(target - h), Math.cos(target - h)));
    expect(gap(turnToward(heading, target, 8, dt))).toBeLessThanOrEqual(gap(heading) + 1e-9);
  });
});

describe('rotateByHeading', () => {
  it('heading이 0이면 그대로다', () => {
    expect(rotateByHeading({ x: 0.2, z: 0.5 }, 0)).toEqual({ x: 0.2, z: 0.5 });
  });

  it('+x를 보고 있으면 몸 기준 앞(+z)이 바닥의 +x가 된다', () => {
    const p = rotateByHeading({ x: 0, z: 1 }, Math.PI / 2);
    expect(p.x).toBeCloseTo(1);
    expect(p.z).toBeCloseTo(0);
  });

  test.prop([point, fc.double({ min: -10, max: 10, noNaN: true })])(
    '길이가 바뀌지 않고, 돌린 만큼 되돌리면 제자리다',
    (p, heading) => {
      const turned = rotateByHeading(p, heading);
      expect(Math.hypot(turned.x, turned.z)).toBeCloseTo(Math.hypot(p.x, p.z));
      const back = rotateByHeading(turned, -heading);
      expect(back.x).toBeCloseTo(p.x);
      expect(back.z).toBeCloseTo(p.z);
    },
  );
});

describe('pickTarget', () => {
  test.prop([point, unit, unit])('항상 범위 안의 점을 고른다', (from, a, b) => {
    expect(inBounds(pickTarget(BOUNDS, from, CONFIG.minDistance, sequence([a, b])))).toBe(true);
  });

  it('지금 위치에서 minDistance보다 가까운 점은 다시 고른다', () => {
    // 첫 번째 후보 (0.5, 0.5)는 출발점과 같아서 버리고 두 번째 후보 (2, 1.5)를 고른다
    const target = pickTarget(
      BOUNDS,
      { x: 0.5, z: 0.5 },
      0.8,
      sequence([0.5, 0.5, 1 - 1e-12, 1 - 1e-12]),
    );
    expect(distance(target, { x: 0.5, z: 0.5 })).toBeGreaterThanOrEqual(0.8);
  });
});

describe('startPaused', () => {
  it('범위 밖에서 시작해도 범위 안으로 옮겨 멈춰 선다', () => {
    const state = startPaused({ x: 9, z: 9 }, 0, CONFIG, sequence([0.5]));
    expect(state.mode).toBe('paused');
    expect(inBounds(state.position)).toBe(true);
  });
});

describe('stepWander', () => {
  const walking: WanderState = {
    mode: 'walking',
    position: { x: 0, z: 0 },
    heading: 0,
    target: { x: 0, z: 1 },
  };

  it('걷는 동안 한 번에 walkSpeed × dt보다 많이 움직이지 않는다', () => {
    const next = stepWander(walking, 0.1, CONFIG, Math.random);
    expect(distance(next.position, walking.position)).toBeCloseTo(0.05);
  });

  it('목표에 닿으면 pauseSeconds 범위 안의 시간 동안 멈춰 선다', () => {
    const next = stepWander(walking, 10, CONFIG, sequence([0.5]));
    expect(next).toMatchObject({ mode: 'paused', position: { x: 0, z: 1 }, remaining: 2 });
  });

  test.prop([unit])('멈춰 서는 시간은 pauseSeconds 범위 안이다', (r) => {
    const next = stepWander(walking, 10, CONFIG, () => r);
    expect(next.mode === 'paused' && next.remaining).toBeGreaterThanOrEqual(1);
    expect(next.mode === 'paused' && next.remaining).toBeLessThanOrEqual(3);
  });

  it('걷는 방향으로 몸을 돌린다', () => {
    const sideways: WanderState = { ...walking, target: { x: 1, z: 0 } };
    expect(stepWander(sideways, 0.05, CONFIG, Math.random).heading).toBeGreaterThan(0);
  });

  it('목표가 등 뒤에 있으면 그 자리에서 몸부터 돌린다', () => {
    const behind: WanderState = { ...walking, target: { x: 0, z: -1 } };
    const next = stepWander(behind, 0.05, CONFIG, Math.random);
    expect(next).toMatchObject({ mode: 'walking', position: { x: 0, z: 0 } });
    expect(Math.abs(next.heading)).toBeGreaterThan(0);
  });

  it('몸을 목표 쪽으로 다 돌리면 걷기 시작한다', () => {
    const behind: WanderState = { ...walking, target: { x: 0, z: -1 } };
    let state: WanderState = behind;
    for (let i = 0; i < 60; i++) state = stepWander(state, 1 / 60, CONFIG, Math.random);
    expect(state.mode).toBe('walking');
    expect(state.position.z).toBeLessThan(0);
  });

  // fc.double은 0에 아주 가까운 값을 많이 만들어 대부분 움직이지 않는다. 각도, 거리, 시간은 정수로 고르게 만든다
  test.prop([
    point,
    degrees,
    degrees,
    fc.integer({ min: 1, max: 1000 }).map((n) => n / 100),
    fc.integer({ min: 1, max: 2000 }).map((ms) => ms / 1000),
  ])(
    '몸이 보는 방향에서 turnInPlaceAngle보다 벗어난 쪽으로는 움직이지 않는다',
    (position, heading, offset, targetDistance, dt) => {
      const toward = heading + offset;
      const target: Point = {
        x: position.x + Math.sin(toward) * targetDistance,
        z: position.z + Math.cos(toward) * targetDistance,
      };
      const state: WanderState = { mode: 'walking', position, heading, target };
      const next = stepWander(state, dt, CONFIG, Math.random);
      fc.pre(distance(next.position, position) > 1e-9);
      const moved = headingTo(position, next.position);
      const gap = Math.abs(Math.atan2(Math.sin(moved - heading), Math.cos(moved - heading)));
      expect(gap).toBeLessThanOrEqual(CONFIG.turnInPlaceAngle + 1e-9);
    },
  );

  it('멈춘 시간이 남아 있으면 제자리에 있다', () => {
    const paused = startPaused({ x: 0, z: 0 }, 0, CONFIG, sequence([1 - 1e-12]));
    const next = stepWander(paused, 1, CONFIG, Math.random);
    expect(next).toMatchObject({ mode: 'paused', position: { x: 0, z: 0 } });
    expect(next.mode === 'paused' && next.remaining).toBeCloseTo(2);
  });

  it('멈춘 시간이 끝나면 새 목표로 걷기 시작한다', () => {
    const paused = startPaused({ x: 0, z: 0 }, 0, CONFIG, sequence([0.5]));
    const next = stepWander(paused, 3, CONFIG, sequence([0.9, 0.9]));
    expect(next.mode).toBe('walking');
    expect(next.mode === 'walking' && distance(next.target, next.position)).toBeGreaterThanOrEqual(
      CONFIG.minDistance,
    );
  });

  test.prop([
    fc.array(fc.double({ min: 0, max: 2, noNaN: true }), { minLength: 1, maxLength: 200 }),
    fc.array(unit, { minLength: 2, maxLength: 20 }),
  ])('언제나 범위 안에 머문다', (steps, randoms) => {
    const random = sequence(randoms);
    let state = startPaused({ x: 0, z: 0 }, 0, CONFIG, random);
    for (const dt of steps) {
      state = stepWander(state, dt, CONFIG, random);
      expect(inBounds(state.position)).toBe(true);
      if (state.mode === 'walking') expect(inBounds(state.target)).toBe(true);
    }
  });
});

describe('startCheering', () => {
  it('그 자리에서 seconds 동안 환호한다', () => {
    expect(startCheering({ x: 0.2, z: 0.1 }, 0.5, 3.5)).toEqual({
      mode: 'cheering',
      position: { x: 0.2, z: 0.1 },
      heading: 0.5,
      remaining: 3.5,
    });
  });

  it('환호하는 동안에는 제자리에 있다', () => {
    const next = stepWander(startCheering({ x: 0, z: 0 }, 0, 3), 1, CONFIG, Math.random);
    expect(next).toMatchObject({ mode: 'cheering', position: { x: 0, z: 0 }, remaining: 2 });
  });

  it('환호가 끝나면 새 목표로 걷기 시작한다', () => {
    const next = stepWander(startCheering({ x: 0, z: 0 }, 0, 3), 3, CONFIG, sequence([0.9, 0.9]));
    expect(next.mode).toBe('walking');
    expect(next.mode === 'walking' && inBounds(next.target)).toBe(true);
  });
});
