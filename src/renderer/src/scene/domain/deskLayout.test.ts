import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import {
  growingSpan,
  naturalSpan,
  placeDesk,
  seatFor,
  type DeskFit,
  type DeskModel,
} from './deskLayout';

const MODEL: DeskModel = {
  minX: -0.95,
  maxX: 0.94,
  minY: -0.8,
  minZ: -0.5,
  maxZ: 0.48,
  laptopTopY: -0.2,
  laptopCenterX: 0.05,
  topWidth: 1.7,
  topDepth: 0.9,
};

const FIT: DeskFit = { laptopTopY: 0.66, laptopCenterX: -0.06, frontEdgeZ: 0.35 };

const modelArb: fc.Arbitrary<DeskModel> = fc
  .record({
    minX: fc.double({ min: -2, max: -0.1, noNaN: true }),
    maxX: fc.double({ min: 0.1, max: 2, noNaN: true }),
    minY: fc.double({ min: -2, max: -0.1, noNaN: true }),
    minZ: fc.double({ min: -2, max: -0.1, noNaN: true }),
    maxZ: fc.double({ min: 0.1, max: 2, noNaN: true }),
    laptopHeight: fc.double({ min: 0.1, max: 2, noNaN: true }),
    laptopCenterX: fc.double({ min: -0.1, max: 0.1, noNaN: true }),
    topWidthRatio: fc.double({ min: 0.5, max: 1, noNaN: true }),
    topDepthRatio: fc.double({ min: 0.5, max: 1, noNaN: true }),
  })
  .map(({ laptopHeight, topWidthRatio, topDepthRatio, ...rest }) => ({
    ...rest,
    laptopTopY: rest.minY + laptopHeight,
    topWidth: (rest.maxX - rest.minX) * topWidthRatio,
    topDepth: (rest.maxZ - rest.minZ) * topDepthRatio,
  }));

const fitArb: fc.Arbitrary<DeskFit> = fc.record({
  laptopTopY: fc.double({ min: 0.1, max: 2, noNaN: true }),
  laptopCenterX: fc.double({ min: -0.5, max: 0.5, noNaN: true }),
  frontEdgeZ: fc.double({ min: 0, max: 1, noNaN: true }),
});

const spanArb = fc.double({ min: 0.5, max: 4, noNaN: true });

describe('placeDesk', () => {
  it('span을 주지 않으면 노트북 윗면 높이에 맞춘 크기로 모든 방향을 똑같이 키운다', () => {
    const [x, y, z] = placeDesk(MODEL, FIT).scale;
    expect(y).toBeCloseTo(0.66 / 0.6);
    expect(x).toBe(y);
    expect(z).toBe(y);
  });

  it('span을 주면 상판의 폭과 깊이의 합이 그 값이 되도록 좌우와 앞뒤만 같은 배율로 키운다', () => {
    const [x, y, z] = placeDesk(MODEL, FIT, 3.2).scale;
    expect(x * MODEL.topWidth + z * MODEL.topDepth).toBeCloseTo(3.2, 9);
    expect(z).toBe(x);
    expect(y).toBeCloseTo(0.66 / 0.6);
  });

  test.prop([modelArb, fitArb, fc.option(spanArb, { nil: undefined })])(
    '책상 바닥이 y=0에 닿는다',
    (model, fit, span) => {
      const { scale, position } = placeDesk(model, fit, span);
      expect(position[1] + model.minY * scale[1]).toBeCloseTo(0, 9);
    },
  );

  test.prop([modelArb, fitArb, fc.option(spanArb, { nil: undefined })])(
    '노트북 윗면이 fit.laptopTopY에 온다',
    (model, fit, span) => {
      const { scale, position } = placeDesk(model, fit, span);
      expect(position[1] + model.laptopTopY * scale[1]).toBeCloseTo(fit.laptopTopY, 9);
    },
  );

  // 책상을 y축으로 180° 돌리므로 모델의 x, z는 부호가 바뀌어 놓인다
  test.prop([modelArb, fitArb, fc.option(spanArb, { nil: undefined })])(
    '돌린 노트북 가운데가 fit.laptopCenterX에 온다',
    (model, fit, span) => {
      const { scale, position } = placeDesk(model, fit, span);
      expect(position[0] - model.laptopCenterX * scale[0]).toBeCloseTo(fit.laptopCenterX, 9);
    },
  );

  test.prop([modelArb, fitArb, fc.option(spanArb, { nil: undefined })])(
    '앉는 쪽 모서리가 fit.frontEdgeZ에 온다',
    (model, fit, span) => {
      const { scale, position } = placeDesk(model, fit, span);
      expect(position[2] - model.maxZ * scale[2]).toBeCloseTo(fit.frontEdgeZ, 9);
    },
  );

  test.prop([modelArb, fitArb, fc.option(spanArb, { nil: undefined })])(
    '왼쪽 끝과 바깥 모서리는 돌린 모델의 끝이다',
    (model, fit, span) => {
      const { scale, position, leftX, farZ } = placeDesk(model, fit, span);
      expect(leftX).toBeCloseTo(position[0] - model.maxX * scale[0], 9);
      expect(farZ).toBeCloseTo(position[2] - model.minZ * scale[2], 9);
      expect(farZ).toBeGreaterThan(fit.frontEdgeZ);
    },
  );
});

describe('naturalSpan', () => {
  test.prop([modelArb, fitArb])(
    'span을 주지 않고 놓은 책상 상판의 폭과 깊이의 합이다',
    (model, fit) => {
      const { scale } = placeDesk(model, fit);
      expect(naturalSpan(model, fit)).toBeCloseTo(
        model.topWidth * scale[0] + model.topDepth * scale[2],
        9,
      );
    },
  );

  test.prop([modelArb, fitArb])('그 폭을 주어 놓아도 배치가 같다', (model, fit) => {
    const uniform = placeDesk(model, fit);
    const given = placeDesk(model, fit, naturalSpan(model, fit));
    given.scale.forEach((v, i) => expect(v).toBeCloseTo(uniform.scale[i] ?? NaN, 9));
  });
});

describe('상판 기준 크기', () => {
  it('상판 밖으로 튀어나온 물건 때문에 에셋이 넓어져도 크기는 상판으로 정한다', () => {
    const wideAsset: DeskModel = { ...MODEL, minX: -1.5, maxX: 1.5 };
    expect(placeDesk(wideAsset, FIT, 3.2).scale).toEqual(placeDesk(MODEL, FIT, 3.2).scale);
    expect(naturalSpan(wideAsset, FIT)).toBeCloseTo(naturalSpan(MODEL, FIT), 9);
  });
});

describe('growingSpan', () => {
  it('레벨 1은 기준 값이고, 레벨이 하나 오를 때마다 기준 값의 growth만큼 커진다', () => {
    expect(growingSpan(1.6, 0.06, 1)).toBeCloseTo(1.6, 9);
    expect(growingSpan(1.6, 0.06, 2)).toBeCloseTo(1.696, 9);
    expect(growingSpan(1.6, 0.06, 5)).toBeCloseTo(1.984, 9);
  });

  test.prop([
    fc.double({ min: 0.1, max: 4, noNaN: true }),
    fc.double({ min: 0.001, max: 0.5, noNaN: true }),
    fc.integer({ min: 1, max: 9 }),
  ])('growth가 양수면 레벨이 오를수록 커진다', (base, growth, level) => {
    expect(growingSpan(base, growth, level + 1)).toBeGreaterThan(growingSpan(base, growth, level));
  });
});

describe('seatFor', () => {
  test.prop([modelArb, fitArb, fc.double({ min: -3, max: 3, noNaN: true })])(
    '의자 자리를 옮기면 책상 왼쪽 끝이 wallX에, 바깥 모서리가 edgeZ에 온다',
    (model, fit, wall) => {
      const desk = placeDesk(model, fit);
      const edge = wall + 2;
      const seat = seatFor(desk, wall, edge);
      expect(seat.x + desk.leftX).toBeCloseTo(wall, 9);
      expect(seat.z + desk.farZ).toBeCloseTo(edge, 9);
    },
  );

  it('책상 끝이 이미 그 자리에 있으면 의자 자리는 원점이다', () => {
    const desk = placeDesk(MODEL, FIT);
    expect(seatFor(desk, desk.leftX, desk.farZ)).toEqual({ x: 0, z: 0 });
  });
});
