import type { Point } from './wander';

/**
 * 책상 모델에서 잰 값(모델 좌표). 노트북 화면이 -z 쪽에 있어 앉는 쪽이 +z다.
 * 모델마다 크기와 노트북 위치가 달라서, 이 값으로 캐릭터 손에 노트북이 오는 배치를 계산한다.
 */
export type DeskModel = {
  readonly minX: number;
  readonly maxX: number;
  /** 바닥 높이. */
  readonly minY: number;
  /** 화면 쪽 모서리. */
  readonly minZ: number;
  /** 앉는 쪽 모서리. */
  readonly maxZ: number;
  /** 노트북 본체 윗면 높이. */
  readonly laptopTopY: number;
  /** 노트북 본체의 좌우 가운데. */
  readonly laptopCenterX: number;
  /** 상판만 잰 좌우 폭. 상판 밖으로 튀어나온 스탠드나 모니터는 넣지 않는다. */
  readonly topWidth: number;
  /** 상판만 잰 앞뒤 깊이. */
  readonly topDepth: number;
};

/** 타이핑하는 캐릭터에 맞춘 책상 자리. 의자 자리(캐릭터 원점) 기준 좌표다. */
export type DeskFit = {
  /** 노트북 본체 윗면이 올 높이. */
  readonly laptopTopY: number;
  /** 노트북 본체 가운데가 올 x. */
  readonly laptopCenterX: number;
  /** 책상 앞(앉는 쪽) 모서리가 올 z. */
  readonly frontEdgeZ: number;
};

/** 의자 자리 기준 책상 배치. 책상은 y축으로 180° 돌려 앉는 쪽이 캐릭터를 보게 놓는다. */
export type DeskPlacement = {
  /** 축마다 키우는 배율. 좌우(x)와 앞뒤(z)는 같고, 높이(y)는 노트북 높이에 맞춘다. */
  readonly scale: readonly [x: number, y: number, z: number];
  readonly position: readonly [x: number, y: number, z: number];
  /** 책상 왼쪽(-x) 끝의 x. */
  readonly leftX: number;
  /** 책상 바깥(+z) 모서리의 z. */
  readonly farZ: number;
};

/** 노트북 윗면이 fit.laptopTopY에 오는 높이 배율. */
const heightScale = (model: DeskModel, fit: DeskFit): number =>
  fit.laptopTopY / (model.laptopTopY - model.minY);

/** 모델 상판의 폭과 깊이의 합(모델 단위). */
const modelSpan = (model: DeskModel): number => model.topWidth + model.topDepth;

/** 높이 배율로 모든 방향을 똑같이 키웠을 때 책상 상판의 폭과 깊이의 합. */
export function naturalSpan(model: DeskModel, fit: DeskFit): number {
  return modelSpan(model) * heightScale(model, fit);
}

/** 레벨에 따른 책상 상판의 폭과 깊이의 합. 레벨 1은 base이고, 레벨이 하나 오를 때마다 base의 growth만큼 커진다. */
export function growingSpan(base: number, growth: number, level: number): number {
  return base * (1 + growth * (level - 1));
}

/**
 * 노트북 윗면 높이가 fit에 맞도록 높이 배율을 정하고, 노트북 가운데와 앞 모서리가 fit에 오도록 옮긴다.
 * span을 주면 상판의 폭과 깊이의 합이 span이 되도록 좌우와 앞뒤를 같은 배율로 키우고, 주지 않으면 높이 배율을 그대로 쓴다.
 * 비스듬히 내려다보는 화면에서는 폭과 깊이가 함께 보이므로, 폭만 맞추면 깊은 모델이 더 커 보인다.
 * 상판 위 물건이 밖으로 튀어나온 모델은 에셋 전체가 상판보다 넓으므로 크기는 상판으로 잰다.
 * 높이는 따로 맞추므로 책상을 키워도 노트북은 타이핑하는 손 아래에 남는다.
 * 180° 돌리므로 모델의 점 (x, z)는 (position.x - x·scale.x, position.z - z·scale.z)에 놓인다.
 */
export function placeDesk(model: DeskModel, fit: DeskFit, span?: number): DeskPlacement {
  const sy = heightScale(model, fit);
  const sxz = span === undefined ? sy : span / modelSpan(model);
  const x = fit.laptopCenterX + model.laptopCenterX * sxz;
  const z = fit.frontEdgeZ + model.maxZ * sxz;
  return {
    scale: [sxz, sy, sxz],
    position: [x, -model.minY * sy, z],
    leftX: x - model.maxX * sxz,
    farZ: z - model.minZ * sxz,
  };
}

/**
 * 책상 왼쪽 끝이 wallX에, 바깥 모서리가 edgeZ에 오도록 옮긴 의자 자리.
 * 책상 크기가 달라도 책상은 같은 벽과 바닥 끝에 붙고, 캐릭터와 의자가 책상을 따라 옮겨 간다.
 */
export function seatFor(desk: DeskPlacement, wallX: number, edgeZ: number): Point {
  return { x: wallX - desk.leftX, z: edgeZ - desk.farZ };
}
