/** 벽에 뚫는 구멍. 그 벽의 로컬 좌표(가로 가운데가 0, 바닥이 0)다. */
export type Opening = {
  readonly centerX: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
};

/** 벽 로컬 좌표의 사각형. x, y는 가운데다. */
export type Box = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

const box = (x0: number, x1: number, y0: number, y1: number): Box => ({
  x: (x0 + x1) / 2,
  y: (y0 + y1) / 2,
  width: x1 - x0,
  height: y1 - y0,
});

/** 길이 length, 높이 height인 벽을 구멍 둘레의 네 조각(왼쪽, 오른쪽, 아래, 위)으로 나눈다. 구멍이 없으면 한 장이다. */
export function wallPieces(length: number, height: number, opening?: Opening): readonly Box[] {
  if (!opening) return [box(-length / 2, length / 2, 0, height)];
  const left = opening.centerX - opening.width / 2;
  const right = opening.centerX + opening.width / 2;
  const top = opening.bottom + opening.height;
  return [
    box(-length / 2, left, 0, height),
    box(right, length / 2, 0, height),
    box(left, right, 0, opening.bottom),
    box(left, right, top, height),
  ];
}
