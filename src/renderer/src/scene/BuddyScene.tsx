import { Suspense, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrthographicCamera, useAnimations, useGLTF } from '@react-three/drei';
import {
  LoopOnce,
  MathUtils,
  Quaternion,
  Vector3,
  type AnimationAction,
  type AnimationClip,
  type Group,
  type Material,
  type Mesh,
  type Object3D,
} from 'three';
import { activityOf } from '@renderer/shared/lib/activity';
import { LEVELS, type Level } from '@renderer/shared/lib/level';
import { useActivityStore } from '@renderer/stores/activityStore';
import { useLevelStore } from '@renderer/stores/levelStore';
import {
  placeDesk,
  seatFor,
  type DeskFit,
  type DeskModel,
  type DeskPlacement,
} from './domain/deskLayout';
import {
  rotateByHeading,
  startCheering,
  startPaused,
  stepWander,
  turnToward,
  type Point,
  type WanderConfig,
  type WanderState,
} from './domain/wander';
import { useLimitedMipmaps } from './mipmap';
import { aimBone } from './pose';
import Room from './Room';

/** public/models의 모델. index.html 기준 상대 경로라 빌드한 앱에서도 같은 경로로 읽는다. */
const MODEL_URL = './models/buddy.glb';
const CHAIR_URL = './models/chair.glb';
/**
 * 타이핑 클립만 담은 파일. Mixamo의 Typing을 scripts/retarget-mixamo.mjs로 buddy 뼈대에 맞춰 만들었고,
 * 엉덩이 평균 위치를 SEATED_HIPS_Y, SEATED_HIPS_Z 근처에 맞춰 두어(`--seat` 옵션) 아래 의자 배치와 어긋나지 않는다.
 */
const TYPING_URL = './models/buddy-typing.glb';
/** 걷다가 멈춰 섰을 때 제자리에서 몸을 들썩이는 클립만 담은 파일. Mixamo의 Orc Idle을 같은 스크립트로 만들었다. */
const IDLE_URL = './models/buddy-idle.glb';
/**
 * 작업을 마치면 의자에서 일어서는 클립만 담은 파일. Mixamo의 Standing Clap에서 일어서는 부분(0~0.77초)만 잘랐다.
 * 첫 프레임 엉덩이를 타이핑 클립의 엉덩이를 좌판 높이로 들어 올린 위치(SEATED_HIPS_Y + SEATED_LIFT)에,
 * 마지막 프레임 높이를 원본의 선 높이에 맞춰 두어(`--range`, `--seat`, `--stand-y` 옵션) 들어 올리지 않고 재생한다.
 */
const STAND_UP_URL = './models/buddy-stand-up.glb';
/**
 * 일어선 뒤 한 번 뛰는 클립만 담은 파일. Mixamo의 Joyful Jump에서 처음 서 있는 부분을 뺀 0.3초부터 잘랐다.
 * 첫 프레임 엉덩이를 일어서는 클립의 마지막 프레임 위치에 맞춰(`--seat` 옵션) 두 클립을 이어 붙인다.
 */
const JUMP_URL = './models/buddy-jump.glb';
/** 작업을 마친 뒤 이 시각(초)이 지나면 의자와 책상이 투명해지기 시작한다. 다 일어선 뒤라 뛰는 전신이 보인다. */
const HIDE_FURNITURE_SECONDS = 0.7;
/** 의자와 책상이 나타나고 사라지는 빠르기. 클수록 빨리 바뀌고, 6이면 0.5초쯤 걸린다. */
const FURNITURE_FADE_DAMPING = 6;
/** 이 불투명도보다 옅으면 그림자를 드리우지 않는다. 거의 사라진 가구의 그림자만 남지 않게 한다. */
const FURNITURE_SHADOW_OPACITY = 0.5;

/**
 * 상태별로 재생할 클립 이름. 대기할 때는 걷기(buddy.glb의 제자리 걷기)와 멈춰 서기를 번갈아 한다.
 * 작업을 마치면 의자에서 일어서고 이어서 한 번 뛴 뒤, 선 자리에서 돌아다닌다.
 */
const CLIPS = {
  stand: 'Idle',
  walk: 'Walking',
  working: 'Typing',
  standUp: 'StandUp',
  jump: 'Jump',
} as const;

/** three.js가 엉덩이 위치 트랙에 붙이는 이름. */
const HIPS_POSITION_TRACK = 'mixamorigHips.position';

/**
 * 사용자 대답을 기다릴 때 덮어쓰는 뼈. Meshy가 내보낸 Mixamo 뼈 이름에서 three.js가 `:`를 뺀 이름이다.
 * 캐릭터가 화면 왼쪽 앞을 보므로 카메라에 가까운 왼팔을 든다.
 */
const BONES = {
  shoulder: 'mixamorigLeftShoulder',
  neck: 'mixamorigNeck',
  head: 'mixamorigHead',
  arm: 'mixamorigLeftArm',
  foreArm: 'mixamorigLeftForeArm',
} as const;

/** Mixamo 뼈는 로컬 +Y가 뼈를 따라 뻗고, 머리는 로컬 +Z가 얼굴 앞이다. */
const ALONG_BONE = new Vector3(0, 1, 0);
const FACE_FORWARD = new Vector3(0, 0, 1);

/** 손을 든 자세로 넘어가는 빠르기와, 손을 흔드는 폭(라디안)과 빠르기(라디안/초). */
const RAISE_DAMPING = 6;
const WAVE_AMPLITUDE = 0.35;
const WAVE_SPEED = 7;

// 손 들기를 계산할 때 다시 쓰는 값
const toCamera = new Vector3();
const bodyLeft = new Vector3();
const shoulderDir = new Vector3();
const armDir = new Vector3();
const foreArmDir = new Vector3();
const bodyWorld = new Quaternion();
const WORLD_UP = new Vector3(0, 1, 0);

type RaiseBones = {
  readonly shoulder?: Object3D;
  readonly neck?: Object3D;
  readonly head?: Object3D;
  readonly arm?: Object3D;
  readonly foreArm?: Object3D;
};

/**
 * 애니메이션이 정한 자세 위에 손 든 자세를 weight만큼 덮어쓴다. 어깨를 들고 위팔을 바깥 위로 벌린 뒤
 * 아래팔을 세워 좌우로 흔들고, 목과 고개는 카메라 쪽으로 돌린다. left는 캐릭터의 왼쪽 방향(월드)이다.
 * 팔 길이가 머리 높이의 절반도 안 되는 체형이라 손은 머리 위가 아니라 얼굴 옆에 온다.
 */
function applyRaiseHand(
  bones: RaiseBones,
  left: Vector3,
  cameraDir: Vector3,
  weight: number,
  time: number,
): void {
  shoulderDir.copy(left).addScaledVector(WORLD_UP, 0.6).normalize();
  armDir.copy(WORLD_UP).addScaledVector(left, 1.0).addScaledVector(cameraDir, 0.3).normalize();
  const wave = WAVE_AMPLITUDE * Math.sin(time * WAVE_SPEED);
  foreArmDir
    .copy(WORLD_UP)
    .addScaledVector(left, wave)
    .addScaledVector(cameraDir, 0.15)
    .normalize();
  if (bones.shoulder) aimBone(bones.shoulder, ALONG_BONE, shoulderDir, weight * 0.6);
  if (bones.arm) aimBone(bones.arm, ALONG_BONE, armDir, weight);
  if (bones.foreArm) aimBone(bones.foreArm, ALONG_BONE, foreArmDir, weight);
  if (bones.neck) aimBone(bones.neck, FACE_FORWARD, cameraDir, weight * 0.5);
  if (bones.head) aimBone(bones.head, FACE_FORWARD, cameraDir, weight);
}

/**
 * 방을 돌린 각도. -45° 돌려 두 벽이 만나는 모서리가 화면 안쪽 가운데에 오게 한다.
 * 캐릭터와 가구도 같은 그룹에 넣어, 캐릭터는 방의 +z(화면 왼쪽 앞)를 본다.
 */
const ROOM_ROTATION_Y = -Math.PI / 4;

/** 바닥 한 변의 길이. 캐릭터 키가 1.7이다. */
const ROOM_SIZE = 2.3;

/** 방 크기에 대한 캐릭터 크기. 의자와 책상도 같은 비율로 줄여 캐릭터와 맞춘 배치를 유지한다. */
const BUDDY_SCALE = 0.945;

/** 바닥 높이. 모델은 발이 y=0이고 키가 1.7이라 이만큼 내려 화면 가운데쯤에 둔다. */
const FLOOR_Y = -0.75;

/** 방 가운데의 위치. 카메라가 이 점을 본다. */
const ROOM_CENTER_X = 0;
const ROOM_CENTER_Z = 0;

/**
 * 아이소메트릭 카메라. 원근 없이(정사영) 방 구석을 대각선 방향에서 내려다봐 벽이 수직으로 서고 바닥이 마름모로 보인다.
 * 방이 -45° 돌아 있어 카메라는 +z 쪽에서 아이소메트릭 각도(약 35.26°)만큼 위에서 본다.
 */
const CAMERA_ELEVATION = Math.atan(1 / Math.SQRT2);
const CAMERA_DISTANCE = 10;
/** 카메라가 보는 점. 방 가운데의 바닥과 벽 사이 높이다. */
const CAMERA_TARGET = [ROOM_CENTER_X, FLOOR_Y + 0.85, ROOM_CENTER_Z] as const;
const CAMERA_POSITION = [
  CAMERA_TARGET[0],
  CAMERA_TARGET[1] + CAMERA_DISTANCE * Math.sin(CAMERA_ELEVATION),
  CAMERA_TARGET[2] + CAMERA_DISTANCE * Math.cos(CAMERA_ELEVATION),
] as const;
/** 창의 짧은 변에 들어올 장면의 폭(월드 단위). 방 바닥 마름모가 여백을 두고 다 들어오는 값이다. */
const VIEW_SIZE = 4.0;

/** 클립을 바꿀 때 겹쳐 넘어가는 시간(초). */
const FADE_SECONDS = 0.4;

/**
 * 의자 배치. 의자 모델은 가운데가 원점이고 높이 1.9, 바닥 y=-0.95, 좌판 윗면 y=0.12,
 * 좌판 가운데 z=0.3이며 등받이가 -z 쪽이다. 캐릭터와 같은 방향(+z)을 보게 둔다.
 * 캐릭터는 좌판 높이에 맞춰 앉으므로, 크기를 키우면 앉은 캐릭터도 같이 올라가 손이 책상 위로 온다.
 * 타이핑할 때 손가락 끝이 노트북 키보드 윗면보다 1cm쯤 위에 오는 크기다.
 */
const CHAIR = {
  scale: 0.515,
  floorY: 0.95,
  seatTopY: 0.12,
  seatCenterZ: 0.3,
} as const;

/** 타이핑 클립에서 엉덩이 관절 높이와, 그 관절에서 엉덩이 아랫면까지의 거리. */
const SEATED_HIPS_Y = 0.307;
const HIPS_TO_SEAT = 0.07;
/** 타이핑 클립에서 엉덩이 관절의 z. 좌판 가운데를 여기에 맞춘다. */
const SEATED_HIPS_Z = 0.05;

/** 앉을 때 캐릭터를 들어 올리는 높이. 좌판 높이에서 앉은 엉덩이 아랫면 높이를 뺀다. */
const SEATED_LIFT = (CHAIR.floorY + CHAIR.seatTopY) * CHAIR.scale - (SEATED_HIPS_Y - HIPS_TO_SEAT);

/**
 * 레벨별 책상 모델과 모델에서 잰 값. 모두 노트북이 놓여 있고, 화면이 -z 쪽이라 앉는 쪽이 +z다.
 * 노트북 본체 윗면과 가운데는 본체 윗면처럼 위를 보는 면을 모아 잰 값이다.
 */
const DESK_MODELS: Readonly<Record<Level, DeskModel & { readonly url: string }>> = {
  1: {
    url: './models/desk-level1.glb',
    minX: -0.951,
    maxX: 0.95,
    minY: -0.898,
    minZ: -0.578,
    maxZ: 0.577,
    laptopTopY: -0.111,
    laptopCenterX: 0.039,
  },
  2: {
    url: './models/desk-level2.glb',
    minX: -0.952,
    maxX: 0.952,
    minY: -0.73,
    minZ: -0.477,
    maxZ: 0.478,
    laptopTopY: -0.112,
    laptopCenterX: -0.037,
  },
  3: {
    url: './models/desk-level3.glb',
    minX: -0.952,
    maxX: 0.952,
    minY: -0.744,
    minZ: -0.457,
    maxZ: 0.455,
    laptopTopY: -0.093,
    laptopCenterX: -0.012,
  },
  4: {
    url: './models/desk-level4.glb',
    minX: -0.951,
    maxX: 0.95,
    minY: -0.77,
    minZ: -0.656,
    maxZ: 0.644,
    laptopTopY: -0.023,
    laptopCenterX: -0.048,
  },
  5: {
    url: './models/desk-level5.glb',
    minX: -0.951,
    maxX: 0.951,
    minY: -0.74,
    minZ: -0.477,
    maxZ: 0.485,
    laptopTopY: -0.119,
    laptopCenterX: -0.02,
  },
};

/** 타이핑하는 손에 맞춘 책상 자리(캐릭터 기준). 어느 레벨이든 노트북이 같은 자리에 오도록 책상 크기와 위치를 정한다. */
const DESK_FIT: DeskFit = {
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

/** 한 번만 재생하고 마지막 자세에서 멈추게 한다. 일어서기와 점프 클립은 선 자세로 끝나 그 자세로 남는다. */
function playOnce(action: AnimationAction): void {
  action.setLoop(LoopOnce, 1);
  action.clampWhenFinished = true;
}

/** 클립의 엉덩이 위치 트랙에서 바닥 위 위치(x, z)를 읽는다. which가 mean이면 모든 프레임의 평균이다. */
function hipsPoint(clip: AnimationClip | undefined, which: 'last' | 'mean'): Point {
  const values = clip?.tracks.find((track) => track.name === HIPS_POSITION_TRACK)?.values;
  if (!values || values.length < 3) return { x: 0, z: 0 };
  const count = values.length / 3;
  if (which === 'last')
    return { x: values[values.length - 3] ?? 0, z: values[values.length - 1] ?? 0 };
  let x = 0;
  let z = 0;
  for (let i = 0; i < count; i++) {
    x += values[i * 3] ?? 0;
    z += values[i * 3 + 2] ?? 0;
  }
  return { x: x / count, z: z / count };
}

/** 모델의 모든 메시가 그림자를 드리우게 한다. */
function useCastShadow(object: Object3D): void {
  useEffect(() => {
    object.traverse((child) => {
      child.castShadow = true;
    });
  }, [object]);
}

/** 메시들의 재질 불투명도를 opacity로 바꾼다. 완전히 불투명할 때는 투명 처리를 꺼 다른 물체와 그리는 순서가 섞이지 않게 한다. */
function applyOpacity(meshes: readonly Mesh[], opacity: number): void {
  const transparent = opacity < 1;
  for (const mesh of meshes) {
    mesh.castShadow = opacity >= FURNITURE_SHADOW_OPACITY;
    const materials: readonly Material[] = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];
    for (const material of materials) {
      material.opacity = opacity;
      if (material.transparent !== transparent) {
        material.transparent = transparent;
        material.needsUpdate = true;
      }
    }
  }
}

/** object의 모든 재질 불투명도를 매 프레임 opacity.current에 맞춘다. */
function useFade(object: Object3D, opacity: RefObject<number>): void {
  const meshes = useRef<readonly Mesh[]>([]);
  useEffect(() => {
    const found: Mesh[] = [];
    object.traverse((child) => {
      if ((child as Mesh).isMesh) found.push(child as Mesh);
    });
    meshes.current = found;
  }, [object]);
  useFrame(() => applyOpacity(meshes.current, opacity.current));
}

type FurnitureProps = {
  /** 0이면 보이지 않고 1이면 불투명하다. 캐릭터가 매 프레임 바꾼다. */
  readonly opacity: RefObject<number>;
};

/** 아이소메트릭 카메라. 창 크기가 바뀌어도 VIEW_SIZE만큼이 창의 짧은 변에 들어오게 확대 배율을 맞춘다. */
function CameraRig(): React.JSX.Element {
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  return (
    <OrthographicCamera
      makeDefault
      position={[...CAMERA_POSITION]}
      zoom={Math.min(width, height) / VIEW_SIZE}
      near={0.1}
      far={50}
      onUpdate={(camera) => camera.lookAt(...CAMERA_TARGET)}
    />
  );
}

/** 책상 왼쪽 끝과 왼쪽 벽 사이 틈. 벽 앞으로 튀어나온 걸레받이에 책상이 박히지 않게 둔다. */
const WALL_GAP = 0.08;

/** 책상 바깥 모서리와 벽이 없는 바닥 끝 사이 틈. */
const EDGE_GAP = 0.04;

/** 레벨 1 책상의 의자 자리 기준 배치. 캐릭터 세트의 방 안 위치를 이 책상에 맞춘다. */
const LEVEL1_DESK = placeDesk(DESK_MODELS[1], DESK_FIT);

/**
 * 캐릭터 세트(캐릭터, 의자, 책상)의 방 안 위치. 레벨 1 책상의 왼쪽 끝은 왼쪽 벽(x=-ROOM_SIZE/2)에 붙이고,
 * 바깥 모서리는 벽이 없는 바닥 끝(z=ROOM_SIZE/2) 바로 앞에 오게 한다.
 */
const BUDDY_ROOM_X = -ROOM_SIZE / 2 + WALL_GAP - LEVEL1_DESK.leftX * BUDDY_SCALE;
const BUDDY_ROOM_Z = ROOM_SIZE / 2 - EDGE_GAP - LEVEL1_DESK.farZ * BUDDY_SCALE;

/**
 * 돌아다닐 때 벽(걸레받이 포함)과 벽 없는 바닥 끝에서 떨어지는 거리(방 단위).
 * 벽 쪽은 걸을 때 흔드는 팔과 몸을 돌리는 동안 나아가는 거리까지 벽에 닿지 않도록 더 띄운다.
 */
const WANDER_WALL_MARGIN = 0.5;
const WANDER_EDGE_MARGIN = 0.25;

/** 방 좌표를 캐릭터 세트 그룹(BUDDY_ROOM에 있고 BUDDY_SCALE로 키운 그룹)의 좌표로 바꾼다. */
const toBuddyX = (roomX: number): number => (roomX - BUDDY_ROOM_X) / BUDDY_SCALE;
const toBuddyZ = (roomZ: number): number => (roomZ - BUDDY_ROOM_Z) / BUDDY_SCALE;

/**
 * 대기할 때 돌아다니는 설정. 범위는 캐릭터 세트 그룹 좌표다. 벽은 x=-ROOM_SIZE/2, z=-ROOM_SIZE/2에 있고
 * +x, +z 쪽은 바닥 끝이다. 걷는 속도는 Walking 클립에서 바닥에 닿은 발이 뒤로 가는 빠르기(약 0.57)에 맞춘다.
 */
const WANDER: WanderConfig = {
  bounds: {
    minX: toBuddyX(-ROOM_SIZE / 2 + WANDER_WALL_MARGIN),
    maxX: toBuddyX(ROOM_SIZE / 2 - WANDER_EDGE_MARGIN),
    minZ: toBuddyZ(-ROOM_SIZE / 2 + WANDER_WALL_MARGIN),
    maxZ: toBuddyZ(ROOM_SIZE / 2 - WANDER_EDGE_MARGIN),
  },
  walkSpeed: 0.55,
  turnRate: 6,
  pauseSeconds: { min: 1.5, max: 3.5 },
  minDistance: 0.6,
  turnInPlaceAngle: Math.PI / 6,
};

/** 작업을 시작하면 의자 자리로 돌아가는 빠르기. */
const SEAT_DAMPING = 6;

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
  const desk = placeDesk(DESK_MODELS[level], DESK_FIT);
  return {
    url: DESK_MODELS[level].url,
    desk,
    seat: seatFor(desk, LEVEL1_DESK.leftX, LEVEL1_DESK.farZ),
  };
}

const DESKS: Readonly<Record<Level, DeskLayout>> = {
  1: deskLayout(1),
  2: deskLayout(2),
  3: deskLayout(3),
  4: deskLayout(4),
  5: deskLayout(5),
};

/** 지금 레벨의 의자 자리. useFrame에서 리렌더 없이 읽는다. */
const currentSeat = (): Point => DESKS[useLevelStore.getState().level].seat;

type DeskProps = FurnitureProps & {
  readonly url: string;
  readonly placement: DeskPlacement;
};

/** 책상. 바닥이 y=0에 닿고 앞 모서리가 캐릭터 무릎 앞에 오도록 옮긴다. */
function Desk({ url, placement, opacity }: DeskProps): React.JSX.Element {
  const { scene } = useGLTF(url);
  useLimitedMipmaps(scene);
  useFade(scene, opacity);
  return (
    <primitive
      object={scene}
      scale={placement.scale}
      rotation={[0, Math.PI, 0]}
      position={[...placement.position]}
    />
  );
}

/** 의자. 바닥이 y=0에 닿고 좌판 가운데가 캐릭터 엉덩이 아래에 오도록 옮긴다. */
function Chair({ opacity }: FurnitureProps): React.JSX.Element {
  const { scene } = useGLTF(CHAIR_URL);
  useLimitedMipmaps(scene);
  useFade(scene, opacity);
  return (
    <primitive
      object={scene}
      scale={CHAIR.scale}
      position={[0, CHAIR.floorY * CHAIR.scale, SEATED_HIPS_Z - CHAIR.seatCenterZ * CHAIR.scale]}
    />
  );
}

/** 말풍선 꼬리 끝이 오는 높이. 앉은 캐릭터 머리 바로 위다(캐릭터 기준, 들어 올린 높이 포함). */
const BUBBLE_Y = 1.58;

/** 말풍선 위치를 계산할 때 다시 쓰는 벡터. 매 프레임 새로 만들지 않는다. */
const bubblePoint = new Vector3();

type StatusBubbleProps = {
  readonly anchor: RefObject<HTMLDivElement | null>;
  /** 작업 중이면 점 세 개가 차례로 튀고, 사용자 대답을 기다리면 물음표가 통통 튄다. */
  readonly kind: 'working' | 'waiting';
};

/** 머리 위에 뜨는 말풍선. Canvas 밖의 DOM이고, Buddy가 매 프레임 머리 위 화면 좌표로 anchor를 옮긴다. */
function StatusBubble({ anchor, kind }: StatusBubbleProps): React.JSX.Element {
  return (
    <div ref={anchor} className="typing-bubble-anchor">
      {kind === 'working' ? (
        <div className="typing-bubble" aria-label="작업 중">
          <span />
          <span />
          <span />
        </div>
      ) : (
        <div className="typing-bubble question-bubble" aria-label="대답을 기다리는 중">
          ?
        </div>
      )}
    </div>
  );
}

type BuddyProps = {
  /** 매 프레임 머리 위 점의 화면 좌표(Canvas 기준 픽셀)를 받는다. */
  readonly onHeadMove: (x: number, y: number) => void;
};

/**
 * 캐릭터. 작업 중이면 의자에 앉아 타이핑하는 클립을 반복하고, 사용자 대답을 기다리면 앉은 채로 손을 들고 정면을 본다.
 * 작업을 마치면 의자에서 일어나 한 번 뛰고, 그다음부터 방 안을 걸어 다니다가 잠깐 멈춰 서서 몸을 들썩이기를 번갈아 한다. 작업을 시작하면 의자 자리로 돌아간다.
 */
function Buddy({ onHeadMove }: BuddyProps): React.JSX.Element {
  const { scene, animations } = useGLTF(MODEL_URL);
  useLimitedMipmaps(scene);
  const { animations: typingClips } = useGLTF(TYPING_URL);
  const { animations: idleClips } = useGLTF(IDLE_URL);
  const { animations: standUpClips } = useGLTF(STAND_UP_URL);
  const { animations: jumpClips } = useGLTF(JUMP_URL);
  const clips = useMemo(
    () => [...animations, ...idleClips, ...typingClips, ...standUpClips, ...jumpClips],
    [animations, idleClips, typingClips, standUpClips, jumpClips],
  );
  const { actions } = useAnimations(clips, scene);
  const activity = useActivityStore((s) => activityOf(s.sessions));
  const working = activity !== 'idle';
  const waiting = activity === 'waiting';
  const layout = useLevelStore((s) => DESKS[s.level]);
  const body = useRef<Group>(null);
  const head = useRef<Object3D>(null);
  const raiseBones = useRef<RaiseBones>({});
  const raiseWeight = useRef(0);
  const wander = useRef<WanderState>(startPaused(currentSeat(), 0, WANDER, Math.random));
  const playing = useRef<string | undefined>(undefined);
  const wasWorking = useRef(working);
  // 의자와 책상의 불투명도. 매 프레임 바뀌므로 ref로 두고, 그릴지 말지만 상태로 둔다
  const furnitureOpacity = useRef(0);
  const [showFurniture, setShowFurniture] = useState(false);
  const cheer = useMemo(() => {
    const find = (name: string): AnimationClip | undefined => clips.find((c) => c.name === name);
    const standUpSeconds = find(CLIPS.standUp)?.duration ?? 0;
    const end = hipsPoint(find(CLIPS.jump), 'last');
    const walk = hipsPoint(find(CLIPS.walk), 'mean');
    // 일어서며 엉덩이가 앞으로 나간다. 점프가 끝난 뒤 걷기 클립의 엉덩이 자리에서 이어 가려면 몸을 이만큼 옮겨야 한다
    return {
      standUpSeconds,
      seconds: standUpSeconds + (find(CLIPS.jump)?.duration ?? 0),
      shift: { x: end.x - walk.x, z: end.z - walk.z },
    };
  }, [clips]);
  // 일어서기 시작할 때 몸 방향으로 돌린 cheer.shift. 일어서고 뛰는 동안 몸은 이만큼 뒤(의자 자리)에 둔다
  const cheerShift = useRef<Point>({ x: 0, z: 0 });
  useCastShadow(scene);

  useEffect(() => {
    raiseBones.current = {
      shoulder: scene.getObjectByName(BONES.shoulder),
      neck: scene.getObjectByName(BONES.neck),
      head: scene.getObjectByName(BONES.head),
      arm: scene.getObjectByName(BONES.arm),
      foreArm: scene.getObjectByName(BONES.foreArm),
    };
  }, [scene]);

  useFrame(({ clock, camera, size }, delta) => {
    if (head.current) {
      // 머리 위 점을 화면 픽셀 좌표로 바꿔 넘긴다
      bubblePoint.setFromMatrixPosition(head.current.matrixWorld).project(camera);
      onHeadMove(((bubblePoint.x + 1) / 2) * size.width, ((1 - bubblePoint.y) / 2) * size.height);
    }
    if (!body.current) return;
    const b = body.current;
    if (wasWorking.current && !working) {
      // 작업을 마친 그 자리(의자)에서 일어나 한 번 뛴다. 다 뛰면 선 자리에서 걷기 시작한다
      cheerShift.current = rotateByHeading(cheer.shift, b.rotation.y);
      wander.current = startCheering(
        { x: b.position.x + cheerShift.current.x, z: b.position.z + cheerShift.current.z },
        b.rotation.y,
        cheer.seconds,
      );
    }
    wasWorking.current = working;
    const w = wander.current;
    const cheerElapsed = w.mode === 'cheering' ? cheer.seconds - w.remaining : Infinity;
    // 작업 중이거나 다 일어서기 전까지는 의자와 책상이 서서히 나타나고, 그 뒤로는 서서히 사라진다
    const furnitureTarget = working || cheerElapsed < HIDE_FURNITURE_SECONDS ? 1 : 0;
    furnitureOpacity.current = MathUtils.damp(
      furnitureOpacity.current,
      furnitureTarget,
      FURNITURE_FADE_DAMPING,
      delta,
    );
    if (furnitureTarget === 0 && furnitureOpacity.current < 0.01) furnitureOpacity.current = 0;
    const isFurnitureShown = furnitureTarget === 1 || furnitureOpacity.current > 0;
    if (isFurnitureShown !== showFurniture) setShowFurniture(isFurnitureShown);

    // 클립을 섞는 비율대로 몸을 옮겨, 클립이 바뀌는 동안 엉덩이가 튀지 않게 한다.
    // 타이핑 클립은 엉덩이가 좌판보다 낮아 SEATED_LIFT만큼 들어 올리고, 타이핑, 일어서기, 점프 클립은 의자 자리 기준이다
    // 한 번도 재생하지 않은 클립도 getEffectiveWeight()가 1이라, mixer가 돌리는 클립만 센다
    const weightOf = (name: string): number => {
      const action = actions[name];
      return action?.isScheduled() ? action.getEffectiveWeight() : 0;
    };
    const typingWeight = weightOf(CLIPS.working);
    const seatWeight = typingWeight + weightOf(CLIPS.standUp) + weightOf(CLIPS.jump);
    b.position.y = SEATED_LIFT * typingWeight;

    if (working) {
      // 의자 자리로 돌아가 정면을 본다. 작업이 끝나면 그 자리에서 일어나 뛴 뒤 걷기 시작한다
      const seat = currentSeat();
      b.position.x = MathUtils.damp(b.position.x, seat.x, SEAT_DAMPING, delta);
      b.position.z = MathUtils.damp(b.position.z, seat.z, SEAT_DAMPING, delta);
      b.rotation.y = turnToward(b.rotation.y, 0, SEAT_DAMPING, delta);
      wander.current = startPaused(
        { x: b.position.x, z: b.position.z },
        b.rotation.y,
        WANDER,
        Math.random,
      );
    } else {
      wander.current = stepWander(wander.current, delta, WANDER, Math.random);
      b.position.x = wander.current.position.x - cheerShift.current.x * seatWeight;
      b.position.z = wander.current.position.z - cheerShift.current.z * seatWeight;
      b.rotation.y = wander.current.heading;
    }

    const mode = wander.current.mode;
    const clip = working
      ? CLIPS.working
      : mode === 'cheering'
        ? cheerElapsed < cheer.standUpSeconds
          ? CLIPS.standUp
          : CLIPS.jump
        : mode === 'walking'
          ? CLIPS.walk
          : CLIPS.stand;
    const next = actions[clip];
    if (clip !== playing.current && next) {
      if (playing.current) actions[playing.current]?.fadeOut(FADE_SECONDS);
      if (clip === CLIPS.standUp || clip === CLIPS.jump) playOnce(next);
      next.reset().fadeIn(FADE_SECONDS).play();
      playing.current = clip;
    }

    // 애니메이션이 뼈를 움직인 뒤(useAnimations의 useFrame이 먼저 돈다) 손 든 자세를 덮어쓴다
    raiseWeight.current = MathUtils.damp(
      raiseWeight.current,
      waiting ? 1 : 0,
      RAISE_DAMPING,
      delta,
    );
    if (raiseWeight.current > 0.001) {
      camera.getWorldDirection(toCamera).negate();
      b.getWorldQuaternion(bodyWorld);
      bodyLeft.set(1, 0, 0).applyQuaternion(bodyWorld);
      applyRaiseHand(
        raiseBones.current,
        bodyLeft,
        toCamera,
        raiseWeight.current,
        clock.elapsedTime,
      );
    }
  });

  // 정면 대신 비스듬히 서도록 y축으로 돌린다
  return (
    <group position={[BUDDY_ROOM_X, 0, BUDDY_ROOM_Z]} scale={BUDDY_SCALE}>
      {showFurniture && (
        // 의자를 불러오는 동안 캐릭터까지 사라지지 않게 따로 감싼다
        <Suspense fallback={null}>
          <group position={[layout.seat.x, 0, layout.seat.z]}>
            <Chair opacity={furnitureOpacity} />
            <Desk url={layout.url} placement={layout.desk} opacity={furnitureOpacity} />
          </group>
        </Suspense>
      )}
      <group ref={body}>
        <primitive object={scene} />
        <object3D ref={head} position={[0, BUBBLE_Y, 0]} />
      </group>
    </group>
  );
}

useGLTF.preload(MODEL_URL);
useGLTF.preload(TYPING_URL);
useGLTF.preload(IDLE_URL);
useGLTF.preload(CHAIR_URL);
// 레벨이 바뀔 때 책상을 불러오느라 의자까지 잠깐 사라지지 않게 모든 레벨의 책상을 미리 받는다
for (const level of LEVELS) useGLTF.preload(DESK_MODELS[level].url);

/** 작은 창의 3D. 방 바깥은 배경을 그리지 않아 창 뒤의 화면이 비쳐 보인다. */
function BuddyScene(): React.JSX.Element {
  const activity = useActivityStore((s) => activityOf(s.sessions));
  const bubble = useRef<HTMLDivElement>(null);
  // 리렌더 없이 말풍선 DOM만 옮긴다
  const moveBubble = (x: number, y: number): void => {
    if (bubble.current) bubble.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  };
  return (
    <div className="buddy-scene">
      <Canvas
        dpr={[1, 2]}
        shadows
        // alpha를 켜고 배경색을 정하지 않아야 투명한 창에서 검은 배경이 생기지 않는다
        gl={{ alpha: true, antialias: true }}
      >
        <CameraRig />
        <ambientLight intensity={1.1} />
        <directionalLight
          position={[1, 4, 4]}
          intensity={2}
          castShadow
          shadow-mapSize={[1024, 1024]}
          shadow-bias={-0.0005}
        />
        <group
          position={[ROOM_CENTER_X, FLOOR_Y, ROOM_CENTER_Z]}
          rotation={[0, ROOM_ROTATION_Y, 0]}
        >
          <Room size={ROOM_SIZE} />
          <Suspense fallback={null}>
            <Buddy onHeadMove={moveBubble} />
          </Suspense>
        </group>
      </Canvas>
      {activity !== 'idle' && <StatusBubble key={activity} anchor={bubble} kind={activity} />}
    </div>
  );
}

export default BuddyScene;
