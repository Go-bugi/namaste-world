/**
 * 캐릭터, 의자, 책상 모델의 경로와 캐릭터 기준 배치. 작은 창의 방과 하루 정리 영상의 스튜디오가 함께 쓴다.
 * 캐릭터는 발이 y=0이고 +z를 본다.
 */

/** public/models의 모델. index.html 기준 상대 경로라 빌드한 앱에서도 같은 경로로 읽는다. */
export const MODEL_URL = './models/buddy.glb';
export const CHAIR_URL = './models/chair.glb';
export const DESK_URL = './models/desk.glb';

/** 상태별로 재생할 클립 이름. 앉는 클립은 Meshy가 이름 없이 내보내 ID가 이름이다. */
export const CLIPS = {
  idle: 'Idle',
  working: '_01a1ca5b_2a67_7718_b212_a05e7af03ea4',
} as const;

/**
 * 의자 배치. 의자 모델은 가운데가 원점이고 높이 1.9, 바닥 y=-0.95, 좌판 윗면 y=0.12,
 * 좌판 가운데 z=0.3이며 등받이가 -z 쪽이다. 캐릭터와 같은 방향(+z)을 보게 둔다.
 */
export const CHAIR = {
  scale: 0.32,
  floorY: 0.95,
  seatTopY: 0.12,
  seatCenterZ: 0.3,
} as const;

/** 앉은 클립에서 엉덩이 관절 높이와, 그 관절에서 엉덩이 아랫면까지의 거리. */
export const SEATED_HIPS_Y = 0.307;
export const HIPS_TO_SEAT = 0.07;
/** 앉은 클립에서 엉덩이 관절의 z. 좌판 가운데를 여기에 맞춘다. */
export const SEATED_HIPS_Z = 0.05;

/** 앉을 때 캐릭터를 들어 올리는 높이. 좌판 높이에서 앉은 엉덩이 아랫면 높이를 뺀다. */
export const SEATED_LIFT =
  (CHAIR.floorY + CHAIR.seatTopY) * CHAIR.scale - (SEATED_HIPS_Y - HIPS_TO_SEAT);

/**
 * 책상 배치. 책상 모델은 가운데가 원점이고 높이 1.84, 바닥 y=-0.92, 앞뒤 깊이 1.23이며,
 * 모니터가 -z 쪽에 있어 앉는 쪽이 +z다. 180° 돌려 앉는 쪽이 캐릭터를 보게 둔다.
 */
export const DESK = {
  scale: 0.85,
  floorY: 0.92,
  halfDepth: 0.62,
  halfWidth: 0.95,
  /** 캐릭터 기준 책상 앞 모서리의 z. 무릎 바로 앞에 온다. */
  frontEdgeZ: 0.3,
  /** 노트북이 상판 가운데에서 비껴 있어 노트북이 캐릭터 정면에 오도록 옆으로 민다. */
  offsetX: 0.36,
} as const;
