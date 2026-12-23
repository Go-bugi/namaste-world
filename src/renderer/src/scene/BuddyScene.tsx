import { Suspense, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { useAnimations, useGLTF } from '@react-three/drei';
import {
  LoopOnce,
  MathUtils,
  Quaternion,
  Vector3,
  type AnimationAction,
  type AnimationClip,
  type Group,
  type Object3D,
} from 'three';
import { activityOf } from '@renderer/shared/lib/activity';
import { LEVELS } from '@renderer/shared/lib/level';
import { useActivityStore } from '@renderer/stores/activityStore';
import { selectShownLevel, useLevelStore } from '@renderer/stores/levelStore';
import {
  BUDDY_ROOM_X,
  BUDDY_ROOM_Z,
  BUDDY_SCALE,
  CHAIR_URL,
  CLIPS,
  DESK_MODELS,
  DESKS,
  MODEL_URL,
  ROOM_SIZE,
  SEATED_LIFT,
  TYPING_URL,
} from './buddyLayout';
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
import { Furniture } from './Furniture';
import { useLimitedMipmaps } from './mipmap';
import { aimBone } from './pose';
import { RoomStage } from './RoomStage';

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

/** 클립을 바꿀 때 겹쳐 넘어가는 시간(초). */
const FADE_SECONDS = 0.4;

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

/** 지금 레벨의 의자 자리. useFrame에서 리렌더 없이 읽는다. */
const currentSeat = (): Point => DESKS[selectShownLevel(useLevelStore.getState())].seat;

/** 말풍선 꼬리 끝이 오는 높이. 앉은 캐릭터 머리 바로 위다(캐릭터 기준, 들어 올린 높이 포함). */
const BUBBLE_Y = 1.58;

/** 말풍선 위치를 계산할 때 다시 쓰는 벡터. 매 프레임 새로 만들지 않는다. */
const bubblePoint = new Vector3();

type StatusBubbleProps = {
  readonly anchor: RefObject<HTMLDivElement | null>;
  /** 작업 중이면 점 세 개가 차례로 튀고, 사용자 대답을 기다리면 물음표가 통통 튄다. */
  readonly kind: 'working' | 'waiting';
};

/** 상태마다 말풍선에 보일 문구. */
const BUBBLE_TEXT = {
  working: '작업하는 중',
  waiting: '대답을 기다리는 중',
} as const;

/** 머리 위에 뜨는 말풍선. Canvas 밖의 DOM이고, Buddy가 매 프레임 머리 위 화면 좌표로 anchor를 옮긴다. */
function StatusBubble({ anchor, kind }: StatusBubbleProps): React.JSX.Element {
  return (
    <div ref={anchor} className="speech-bubble-anchor">
      <div className={`speech-bubble speech-bubble--${kind}`}>
        {kind === 'working' ? (
          <span className="speech-bubble__dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        ) : (
          <span className="speech-bubble__question" aria-hidden="true">
            ?
          </span>
        )}
        <span>{BUBBLE_TEXT[kind]}</span>
      </div>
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
  const level = useLevelStore(selectShownLevel);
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
    <>
      {showFurniture && (
        // 의자를 불러오는 동안 캐릭터까지 사라지지 않게 따로 감싼다
        <Suspense fallback={null}>
          <Furniture level={level} opacity={furnitureOpacity} />
        </Suspense>
      )}
      <group position={[BUDDY_ROOM_X, 0, BUDDY_ROOM_Z]} scale={BUDDY_SCALE}>
        <group ref={body}>
          <primitive object={scene} />
          <object3D ref={head} position={[0, BUBBLE_Y, 0]} />
        </group>
      </group>
    </>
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
        <RoomStage>
          <Suspense fallback={null}>
            <Buddy onHeadMove={moveBubble} />
          </Suspense>
        </RoomStage>
      </Canvas>
      {activity !== 'idle' && <StatusBubble key={activity} anchor={bubble} kind={activity} />}
    </div>
  );
}

export default BuddyScene;
