import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import { placeDesk, seatFor, type DeskFit, type DeskModel } from './deskLayout';

const MODEL: DeskModel = {
  minX: -0.95,
  maxX: 0.94,
  minY: -0.8,
  minZ: -0.5,
  maxZ: 0.48,
  laptopTopY: -0.2,
  laptopCenterX: 0.05,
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
  })
  .map(({ laptopHeight, ...rest }) => ({ ...rest, laptopTopY: rest.minY + laptopHeight }));

const fitArb: fc.Arbitrary<DeskFit> = fc.record({
  laptopTopY: fc.double({ min: 0.1, max: 2, noNaN: true }),
  laptopCenterX: fc.double({ min: -0.5, max: 0.5, noNaN: true }),
  frontEdgeZ: fc.double({ min: 0, max: 1, noNaN: true }),
});

describe('placeDesk', () => {
  it('노트북 윗면 높이가 맞도록 크기를 정한다', () => {
    expect(placeDesk(MODEL, FIT).scale).toBeCloseTo(0.66 / 0.6);
  });

  test.prop([modelArb, fitArb])('책상 바닥이 y=0에 닿는다', (model, fit) => {
    const { scale, position } = placeDesk(model, fit);
    expect(position[1] + model.minY * scale).toBeCloseTo(0, 9);
  });

  test.prop([modelArb, fitArb])('노트북 윗면이 fit.laptopTopY에 온다', (model, fit) => {
    const { scale, position } = placeDesk(model, fit);
    expect(position[1] + model.laptopTopY * scale).toBeCloseTo(fit.laptopTopY, 9);
  });

  // 책상을 y축으로 180° 돌리므로 모델의 x, z는 부호가 바뀌어 놓인다
  test.prop([modelArb, fitArb])('돌린 노트북 가운데가 fit.laptopCenterX에 온다', (model, fit) => {
    const { scale, position } = placeDesk(model, fit);
    expect(position[0] - model.laptopCenterX * scale).toBeCloseTo(fit.laptopCenterX, 9);
  });

  test.prop([modelArb, fitArb])('앉는 쪽 모서리가 fit.frontEdgeZ에 온다', (model, fit) => {
    const { scale, position } = placeDesk(model, fit);
    expect(position[2] - model.maxZ * scale).toBeCloseTo(fit.frontEdgeZ, 9);
  });

  test.prop([modelArb, fitArb])('왼쪽 끝과 바깥 모서리는 돌린 모델의 끝이다', (model, fit) => {
    const { scale, position, leftX, farZ } = placeDesk(model, fit);
    expect(leftX).toBeCloseTo(position[0] - model.maxX * scale, 9);
    expect(farZ).toBeCloseTo(position[2] - model.minZ * scale, 9);
    expect(farZ).toBeGreaterThan(fit.frontEdgeZ);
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
