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
  readonly scale: number;
  readonly position: readonly [x: number, y: number, z: number];
  /** 책상 왼쪽(-x) 끝의 x. */
  readonly leftX: number;
  /** 책상 바깥(+z) 모서리의 z. */
  readonly farZ: number;
};

/**
 * 노트북 윗면 높이가 fit에 맞도록 책상 크기를 정하고, 노트북 가운데와 앞 모서리가 fit에 오도록 옮긴다.
 * 180° 돌리므로 모델의 점 (x, z)는 (position.x - x·scale, position.z - z·scale)에 놓인다.
 */
export function placeDesk(model: DeskModel, fit: DeskFit): DeskPlacement {
  const scale = fit.laptopTopY / (model.laptopTopY - model.minY);
  const x = fit.laptopCenterX + model.laptopCenterX * scale;
  const z = fit.frontEdgeZ + model.maxZ * scale;
  return {
    scale,
    position: [x, -model.minY * scale, z],
    leftX: x - model.maxX * scale,
    farZ: z - model.minZ * scale,
  };
}

/**
 * 책상 왼쪽 끝이 wallX에, 바깥 모서리가 edgeZ에 오도록 옮긴 의자 자리.
 * 책상 크기가 달라도 책상은 같은 벽과 바닥 끝에 붙고, 캐릭터와 의자가 책상을 따라 옮겨 간다.
 */
export function seatFor(desk: DeskPlacement, wallX: number, edgeZ: number): Point {
  return { x: wallX - desk.leftX, z: edgeZ - desk.farZ };
}
