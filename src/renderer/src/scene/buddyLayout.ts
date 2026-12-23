import type { Level } from '@renderer/shared/lib/level';
import {
  growingSpan,
  naturalSpan,
  placeDesk,
  seatFor,
  type DeskFit,
  type DeskModel,
  type DeskPlacement,
} from './domain/deskLayout';
import type { Point } from './domain/wander';

/**
 * 캐릭터, 의자, 책상 모델의 경로와 캐릭터 기준 배치. 작은 창의 방, 상태 탭의 방 미리보기, 하루 정리 영상의 스튜디오가 함께 쓴다.
 * 캐릭터는 발이 y=0이고 +z를 본다.
 */

/** public/models의 모델. index.html 기준 상대 경로라 빌드한 앱에서도 같은 경로로 읽는다. */
export const MODEL_URL = './models/buddy.glb';
export const CHAIR_URL = './models/chair.glb';
/**
 * 타이핑 클립만 담은 파일. Mixamo의 Typing을 scripts/retarget-mixamo.mjs로 buddy 뼈대에 맞춰 만들었고,
 * 엉덩이 평균 위치를 SEATED_HIPS_Y, SEATED_HIPS_Z 근처에 맞춰 두어(`--seat` 옵션) 아래 의자 배치와 어긋나지 않는다.
 */
export const TYPING_URL = './models/buddy-typing.glb';

/**
 * 상태별로 재생할 클립 이름. 대기할 때는 걷기(buddy.glb의 제자리 걷기)와 멈춰 서기를 번갈아 한다.
 * 작업을 마치면 의자에서 일어서고 이어서 한 번 뛴 뒤, 선 자리에서 돌아다닌다.
 */
export const CLIPS = {
  stand: 'Idle',
  walk: 'Walking',
  working: 'Typing',
  standUp: 'StandUp',
  jump: 'Jump',
} as const;

/**
 * 의자 배치. 의자 모델은 가운데가 원점이고 높이 1.9, 좌우 폭 1.38, 바닥 y=-0.95, 좌판 윗면 y=0.12,
 * 좌판 가운데 z=0.3이며 등받이가 -z 쪽이다. 캐릭터와 같은 방향(+z)을 보게 둔다.
 * 캐릭터는 좌판 높이에 맞춰 앉으므로, 크기를 키우면 앉은 캐릭터도 같이 올라가 손이 책상 위로 온다.
 * 타이핑할 때 손가락 끝이 노트북 키보드 윗면보다 1cm쯤 위에 오는 크기다.
 */
export const CHAIR = {
  scale: 0.515,
  halfWidth: 0.692,
  floorY: 0.95,
  seatTopY: 0.12,
  seatCenterZ: 0.3,
} as const;

/** 타이핑 클립에서 엉덩이 관절 높이와, 그 관절에서 엉덩이 아랫면까지의 거리. */
export const SEATED_HIPS_Y = 0.307;
export const HIPS_TO_SEAT = 0.07;
/** 타이핑 클립에서 엉덩이 관절의 z. 좌판 가운데를 여기에 맞춘다. */
export const SEATED_HIPS_Z = 0.05;

/** 앉을 때 캐릭터를 들어 올리는 높이. 좌판 높이에서 앉은 엉덩이 아랫면 높이를 뺀다. */
export const SEATED_LIFT =
  (CHAIR.floorY + CHAIR.seatTopY) * CHAIR.scale - (SEATED_HIPS_Y - HIPS_TO_SEAT);

/**
 * 레벨별 책상 모델과 모델에서 잰 값. 모두 화면이 -z 쪽이라 앉는 쪽이 +z다.
 * 레벨 4, 5는 노트북 대신 모니터와 키보드가 있어, `laptopTopY`와 `laptopCenterX`에 키보드 윗면과 가운데를 넣는다.
 * 노트북 본체 윗면과 가운데, 상판 폭과 깊이는 위를 보는 면을 모아 잰 값이다. 상판은 그중 가장 넓은 높이의 면이다.
 */
export const DESK_MODELS: Readonly<Record<Level, DeskModel & { readonly url: string }>> = {
  1: {
    url: './models/desk-level1.glb',
    minX: -0.951,
    // 상판 끝은 maxX 0.952, minZ -0.53이다. 다른 레벨은 옆이나 뒤에 헤드폰이 걸려 상판이 벽과 바닥 끝에서 떨어지므로,
    // 헤드폰이 없는 이 책상도 비슷하게 떨어지도록 여백을 더한다
    maxX: 1.144,
    minY: -0.91,
    minZ: -0.626,
    maxZ: 0.53,
    laptopTopY: -0.115,
    laptopCenterX: 0.036,
    topWidth: 1.85,
    topDepth: 1.047,
  },
  2: {
    url: './models/desk-level2.glb',
    minX: -0.952,
    maxX: 0.952,
    minY: -0.791,
    minZ: -0.587,
    maxZ: 0.589,
    laptopTopY: -0.12,
    laptopCenterX: -0.159,
    topWidth: 1.756,
    topDepth: 0.917,
  },
  3: {
    url: './models/desk-level3.glb',
    minX: -0.95,
    maxX: 0.845,
    minY: -0.675,
    minZ: -0.548,
    maxZ: 0.56,
    laptopTopY: -0.111,
    laptopCenterX: 0.049,
    topWidth: 1.715,
    topDepth: 0.92,
  },
  4: {
    url: './models/desk-level4.glb',
    minX: -0.952,
    maxX: 0.952,
    minY: -0.671,
    minZ: -0.475,
    maxZ: 0.474,
    laptopTopY: -0.08,
    laptopCenterX: -0.105,
    topWidth: 1.717,
    topDepth: 0.947,
  },
  5: {
    url: './models/desk-level5.glb',
    minX: -0.95,
    maxX: 0.941,
    minY: -0.592,
    minZ: -0.491,
    maxZ: 0.44,
    laptopTopY: -0.022,
    laptopCenterX: -0.066,
    topWidth: 1.809,
    topDepth: 0.827,
  },
};

/** 타이핑하는 손에 맞춘 책상 자리(캐릭터 기준). 어느 레벨이든 노트북이 같은 자리에 오도록 책상 크기와 위치를 정한다. */
export const DESK_FIT: DeskFit = {
  /** 노트북 본체 윗면이 타이핑하는 손가락 끝보다 2cm쯤 아래에 오는 높이. */
  laptopTopY: 0.662,
  /** 노트북 본체 가운데가 타이핑하는 두 손 사이에 오는 x. */
  laptopCenterX: -0.063,
  /**
   * 책상 앞 모서리. 상판이 앉은 허벅지보다 낮으므로, 무릎 앞 끝(z≈0.35)에 맞춰 무릎이 상판 위로 올라오지 않게 한다.
   * 노트북이 앞 모서리 가까이 있어 손가락 끝(z≈0.5)이 키보드 앞쪽에 닿는다.
   */
  frontEdgeZ: 0.35,
};

/**
 * 레벨이 하나 오를 때마다 책상 상판의 폭과 깊이의 합이 커지는 비율(레벨 1 책상 기준). 레벨 5는 레벨 1의 1.24배이고,
 * 이보다 키우면 상판 밖으로 튀어나온 물건까지 포함한 레벨 3, 5 책상이 방 폭에 너무 가까워진다.
 */
export const DESK_GROWTH = 0.06;

/** 레벨 1 책상을 높이에 맞춰 놓았을 때 상판의 폭과 깊이의 합. 레벨마다 이 값에서 DESK_GROWTH씩 커진다. */
const BASE_DESK_SPAN = naturalSpan(DESK_MODELS[1], DESK_FIT);

/**
 * 레벨의 책상 배치(캐릭터 기준). 높이는 노트북이 타이핑하는 손 아래에 오도록 맞추고,
 * 폭과 깊이는 화면에 보이는 크기가 레벨이 오를수록 일정하게 커지도록 상판의 폭과 깊이의 합으로 맞춘다.
 */
export function deskPlacement(level: Level): DeskPlacement {
  return placeDesk(DESK_MODELS[level], DESK_FIT, growingSpan(BASE_DESK_SPAN, DESK_GROWTH, level));
}

/** 바닥 한 변의 길이. 캐릭터 키가 1.7이다. */
export const ROOM_SIZE = 2.3;

/** 방 크기에 대한 캐릭터 크기. 의자와 책상도 같은 비율로 줄여 캐릭터와 맞춘 배치를 유지한다. */
export const BUDDY_SCALE = 0.945;

/** 책상 왼쪽 끝과 왼쪽 벽 사이 틈. 벽 앞으로 튀어나온 걸레받이에 책상이 박히지 않게 둔다. */
const WALL_GAP = 0.08;

/** 책상 바깥 모서리와 벽이 없는 바닥 끝 사이 틈. */
const EDGE_GAP = 0.04;

/** 레벨 1 책상의 의자 자리 기준 배치. 캐릭터 세트의 방 안 위치를 이 책상에 맞춘다. */
const LEVEL1_DESK = deskPlacement(1);

/**
 * 캐릭터 세트(캐릭터, 의자, 책상)의 방 안 위치. 레벨 1 책상의 왼쪽 끝은 왼쪽 벽(x=-ROOM_SIZE/2)에 붙이고,
 * 바깥 모서리는 벽이 없는 바닥 끝(z=ROOM_SIZE/2) 바로 앞에 오게 한다.
 */
export const BUDDY_ROOM_X = -ROOM_SIZE / 2 + WALL_GAP - LEVEL1_DESK.leftX * BUDDY_SCALE;
export const BUDDY_ROOM_Z = ROOM_SIZE / 2 - EDGE_GAP - LEVEL1_DESK.farZ * BUDDY_SCALE;

type DeskLayout = {
  readonly url: string;
  /** 의자 자리 기준 책상 배치. */
  readonly desk: DeskPlacement;
  /** 캐릭터 세트 그룹 좌표의 의자 자리. 레벨 1은 원점이다. */
  readonly seat: Point;
};

/**
 * 레벨의 책상과 의자 자리. 책상 크기가 달라도 왼쪽 끝과 바깥 모서리는 레벨 1 책상과 같은 벽과 바닥 끝에 붙이고,
 * 의자와 캐릭터가 책상을 따라 옮겨 간다.
 */
function deskLayout(level: Level): DeskLayout {
  const desk = deskPlacement(level);
  return {
    url: DESK_MODELS[level].url,
    desk,
    seat: seatFor(desk, LEVEL1_DESK.leftX, LEVEL1_DESK.farZ),
  };
}

export const DESKS: Readonly<Record<Level, DeskLayout>> = {
  1: deskLayout(1),
  2: deskLayout(2),
  3: deskLayout(3),
  4: deskLayout(4),
  5: deskLayout(5),
};
