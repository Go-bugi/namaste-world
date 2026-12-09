/** 바닥 위의 점. y(높이)는 다루지 않는다. */
export type Point = { readonly x: number; readonly z: number };

/** 돌아다닐 수 있는 바닥 범위. 벽과 바닥 끝에서 몸 두께만큼 안쪽이다. */
export type Bounds = {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
};

/** 대기할 때 돌아다니는 상태. 목표 지점으로 걷거나, 잠깐 멈춰 서 있거나, 작업을 마치고 그 자리에서 환호한다. heading은 +z가 0, +x가 π/2인 라디안이다. */
export type WanderState =
  | {
      readonly mode: 'walking';
      readonly position: Point;
      readonly heading: number;
      readonly target: Point;
    }
  | {
      readonly mode: 'paused';
      readonly position: Point;
      readonly heading: number;
      /** 멈춰 서 있을 남은 시간(초). */
      readonly remaining: number;
    }
  | {
      readonly mode: 'cheering';
      readonly position: Point;
      readonly heading: number;
      /** 환호할 남은 시간(초). */
      readonly remaining: number;
    };

export type WanderConfig = {
  readonly bounds: Bounds;
  /** 걷는 속도(단위/초). 걷기 클립의 보폭에 맞춰야 발이 미끄러져 보이지 않는다. */
  readonly walkSpeed: number;
  /** 걷는 방향으로 몸을 돌리는 빠르기. 클수록 빨리 돈다. */
  readonly turnRate: number;
  /** 목표에 닿은 뒤 멈춰 서는 시간(초). 이 범위에서 매번 무작위로 정한다. */
  readonly pauseSeconds: { readonly min: number; readonly max: number };
  /** 다음 목표를 지금 위치에서 최소 이만큼 떨어진 곳으로 고른다. */
  readonly minDistance: number;
  /** 몸이 보는 방향과 목표 방향이 이 각도(라디안)보다 벌어져 있으면 걷지 않고 그 자리에서 몸부터 돌린다. */
  readonly turnInPlaceAngle: number;
};

/** 0 이상 1 미만의 난수를 돌려주는 함수. */
export type Random = () => number;

/** 가까운 목표만 나와도 끝없이 고르지 않도록 다시 고르는 횟수를 제한한다. */
const MAX_PICKS = 8;

/** 목표에 이만큼 가까워지면 닿은 것으로 본다. */
const ARRIVE_EPSILON = 1e-6;

/** p를 범위 안으로 옮긴다. 범위 밖이면 가장 가까운 경계 위의 점이 된다. */
export function clampToBounds(p: Point, b: Bounds): Point {
  return {
    x: Math.min(Math.max(p.x, b.minX), b.maxX),
    z: Math.min(Math.max(p.z, b.minZ), b.maxZ),
  };
}

/** from에서 to를 바라보는 방향. */
export function headingTo(from: Point, to: Point): number {
  return Math.atan2(to.x - from.x, to.z - from.z);
}

/** 몸 기준 좌표 p(+z가 앞)를 heading을 보고 선 몸의 바닥 좌표 변위로 바꾼다. three.js의 y축 회전과 같다. */
export function rotateByHeading(p: Point, heading: number): Point {
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  return { x: p.x * cos + p.z * sin, z: -p.x * sin + p.z * cos };
}

/** 두 각도의 차이를 -π~π로 줄인다. */
const angleGap = (from: number, to: number): number =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** heading을 target 쪽으로 dt초만큼 돌린다. 짧은 쪽으로 돌고, 지수 감쇠라 목표를 지나치지 않는다. */
export function turnToward(heading: number, target: number, rate: number, dt: number): number {
  return heading + angleGap(heading, target) * (1 - Math.exp(-rate * dt));
}

/** 범위 안에서 다음 목표를 고른다. from에서 minDistance 이상 떨어진 점이 나올 때까지 몇 번 다시 고른다. */
export function pickTarget(b: Bounds, from: Point, minDistance: number, random: Random): Point {
  const candidate = (): Point => ({
    x: b.minX + random() * (b.maxX - b.minX),
    z: b.minZ + random() * (b.maxZ - b.minZ),
  });
  let best = candidate();
  for (let i = 1; i < MAX_PICKS; i++) {
    if (Math.hypot(best.x - from.x, best.z - from.z) >= minDistance) break;
    best = candidate();
  }
  return best;
}

/** 이번에 멈춰 설 시간. */
const pauseDuration = ({ pauseSeconds }: WanderConfig, random: Random): number =>
  pauseSeconds.min + random() * (pauseSeconds.max - pauseSeconds.min);

/** position에 멈춰 서는 것부터 시작한다. 범위 밖이면 범위 안으로 옮긴다. */
export function startPaused(
  position: Point,
  heading: number,
  config: WanderConfig,
  random: Random,
): WanderState {
  return {
    mode: 'paused',
    position: clampToBounds(position, config.bounds),
    heading,
    remaining: pauseDuration(config, random),
  };
}

/** position에서 seconds 동안 환호한다. 끝나면 새 목표로 걷기 시작한다. */
export function startCheering(position: Point, heading: number, seconds: number): WanderState {
  return { mode: 'cheering', position, heading, remaining: seconds };
}

/**
 * dt초 뒤의 상태. 걷다가 목표에 닿으면 잠깐 멈춰 서고, 멈추거나 환호하는 시간이 끝나면 새 목표로 걷는다.
 * 목표가 몸이 보는 방향에서 turnInPlaceAngle보다 벗어나 있으면 그 자리에서 돌기만 해, 옆걸음이나 뒷걸음으로 보이지 않게 한다.
 */
export function stepWander(
  state: WanderState,
  dt: number,
  config: WanderConfig,
  random: Random,
): WanderState {
  if (state.mode === 'paused' || state.mode === 'cheering') {
    const remaining = state.remaining - dt;
    if (remaining > 0) return { ...state, remaining };
    return {
      mode: 'walking',
      position: state.position,
      heading: state.heading,
      target: pickTarget(config.bounds, state.position, config.minDistance, random),
    };
  }

  const { position, target } = state;
  const toward = headingTo(position, target);
  const heading = turnToward(state.heading, toward, config.turnRate, dt);
  if (Math.abs(angleGap(state.heading, toward)) > config.turnInPlaceAngle) {
    return { ...state, heading };
  }
  const gap = Math.hypot(target.x - position.x, target.z - position.z);
  const step = config.walkSpeed * dt;
  if (gap - step <= ARRIVE_EPSILON) {
    return {
      mode: 'paused',
      position: target,
      heading: state.heading,
      remaining: pauseDuration(config, random),
    };
  }
  const ratio = step / gap;
  return {
    mode: 'walking',
    position: {
      x: position.x + (target.x - position.x) * ratio,
      z: position.z + (target.z - position.z) * ratio,
    },
    heading,
    target,
  };
}
