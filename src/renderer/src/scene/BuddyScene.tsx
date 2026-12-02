import { Suspense, useEffect, useMemo, useRef, type RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrthographicCamera, useAnimations, useGLTF } from '@react-three/drei';
import {
  AnimationClip,
  AnimationUtils,
  MathUtils,
  Quaternion,
  Vector3,
  type Group,
  type Object3D,
} from 'three';
import { activityOf } from '@renderer/shared/lib/activity';
import { useActivityStore } from '@renderer/stores/activityStore';
import { aimBone } from './pose';
import Room from './Room';

/** public/models의 모델. index.html 기준 상대 경로라 빌드한 앱에서도 같은 경로로 읽는다. */
const MODEL_URL = './models/buddy.glb';
const CHAIR_URL = './models/chair.glb';
const DESK_URL = './models/desk.glb';

/** 상태별로 재생할 클립 이름. 앉는 클립은 Meshy가 이름 없이 내보내 ID가 이름이다. */
const CLIPS = {
  idle: 'Idle',
  working: '_01a1ca5b_2a67_7718_b212_a05e7af03ea4',
} as const;

/**
 * 서 있는 자세는 두리번거리는 Alert 클립에서 한 프레임만 잘라 쓴다.
 * 2.3초 부근은 엉덩이, 허리, 목, 고개가 모두 정면에 가깝다.
 */
const IDLE_SOURCE_CLIP = 'Alert';
const IDLE_POSE_SECONDS = 2.3;
const CLIP_FPS = 30;

/** 서 있을 때 숨 쉬듯 몸이 오르내리는 폭(키 대비 비율)과 빠르기(라디안/초). */
const BREATH_AMPLITUDE = 0.012;
const BREATH_SPEED = 2.2;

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

/** source에서 seconds 시점의 자세 한 프레임만 담은 클립을 만든다. 반복 재생하면 그 자세로 멈춰 있다. */
function poseClip(source: AnimationClip, name: string, seconds: number): AnimationClip {
  const frame = Math.round(seconds * CLIP_FPS);
  return AnimationUtils.subclip(source, name, frame, frame + 1, CLIP_FPS);
}

/**
 * 방을 돌린 각도. -45° 돌려 두 벽이 만나는 모서리가 화면 안쪽 가운데에 오게 한다.
 * 캐릭터와 가구도 같은 그룹에 넣어, 캐릭터는 방의 +z(화면 왼쪽 앞)를 본다.
 */
const ROOM_ROTATION_Y = -Math.PI / 4;

/** 바닥 한 변의 길이. 캐릭터 키가 1.7이다. */
const ROOM_SIZE = 2.3;

/** 방 크기에 대한 캐릭터 크기. 의자와 책상도 같은 비율로 줄여 캐릭터와 맞춘 배치를 유지한다. */
const BUDDY_SCALE = 1.05;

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
 */
const CHAIR = {
  scale: 0.32,
  floorY: 0.95,
  seatTopY: 0.12,
  seatCenterZ: 0.3,
} as const;

/** 앉은 클립에서 엉덩이 관절 높이와, 그 관절에서 엉덩이 아랫면까지의 거리. */
const SEATED_HIPS_Y = 0.307;
const HIPS_TO_SEAT = 0.07;
/** 앉은 클립에서 엉덩이 관절의 z. 좌판 가운데를 여기에 맞춘다. */
const SEATED_HIPS_Z = 0.05;

/** 앉을 때 캐릭터를 들어 올리는 높이. 좌판 높이에서 앉은 엉덩이 아랫면 높이를 뺀다. */
const SEATED_LIFT = (CHAIR.floorY + CHAIR.seatTopY) * CHAIR.scale - (SEATED_HIPS_Y - HIPS_TO_SEAT);

/** 캐릭터가 의자 높이로 오르내리는 속도. 클수록 빨리 따라간다. */
const LIFT_DAMPING = 8;

/**
 * 책상 배치. 책상 모델은 가운데가 원점이고 높이 1.84, 바닥 y=-0.92, 앞뒤 깊이 1.23이며,
 * 모니터가 -z 쪽에 있어 앉는 쪽이 +z다. 180° 돌려 앉는 쪽이 캐릭터를 보게 둔다.
 */
const DESK = {
  scale: 0.85,
  floorY: 0.92,
  halfDepth: 0.62,
  halfWidth: 0.95,
  /** 캐릭터 기준 책상 앞 모서리의 z. 무릎 바로 앞에 온다. */
  frontEdgeZ: 0.3,
  /** 노트북이 상판 가운데에서 비껴 있어 노트북이 캐릭터 정면에 오도록 옆으로 민다. */
  offsetX: 0.36,
} as const;

/** 모델의 모든 메시가 그림자를 드리우게 한다. */
function useCastShadow(object: Object3D): void {
  useEffect(() => {
    object.traverse((child) => {
      child.castShadow = true;
    });
  }, [object]);
}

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

/**
 * 캐릭터 세트(캐릭터, 의자, 책상)의 방 안 위치. 책상 왼쪽 끝은 왼쪽 벽(x=-ROOM_SIZE/2)에 붙이고,
 * 책상 바깥 모서리는 벽이 없는 바닥 끝(z=ROOM_SIZE/2) 바로 앞에 오게 한다.
 * 책상은 180° 돌아 있어 왼쪽 끝이 캐릭터 기준 DESK.offsetX - halfWidth, 바깥 모서리가 frontEdgeZ + 깊이에 있다.
 */
const BUDDY_ROOM_X =
  -ROOM_SIZE / 2 + (DESK.halfWidth * DESK.scale - DESK.offsetX) * BUDDY_SCALE + WALL_GAP;
const BUDDY_ROOM_Z =
  ROOM_SIZE / 2 - (DESK.frontEdgeZ + 2 * DESK.halfDepth * DESK.scale) * BUDDY_SCALE - EDGE_GAP;

/** 책상. 바닥이 y=0에 닿고 앞 모서리가 캐릭터 무릎 앞에 오도록 옮긴다. */
function Desk(): React.JSX.Element {
  const { scene } = useGLTF(DESK_URL);
  useCastShadow(scene);
  return (
    <primitive
      object={scene}
      scale={DESK.scale}
      rotation={[0, Math.PI, 0]}
      position={[
        DESK.offsetX,
        DESK.floorY * DESK.scale,
        DESK.frontEdgeZ + DESK.halfDepth * DESK.scale,
      ]}
    />
  );
}

/** 의자. 바닥이 y=0에 닿고 좌판 가운데가 캐릭터 엉덩이 아래에 오도록 옮긴다. */
function Chair(): React.JSX.Element {
  const { scene } = useGLTF(CHAIR_URL);
  useCastShadow(scene);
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
 * 캐릭터. 작업 중이면 의자에 앉는 클립을 반복하고, 사용자 대답을 기다리면 앉은 채로 손을 들고 정면을 본다.
 * 아니면 가만히 서서 숨만 쉰다.
 */
function Buddy({ onHeadMove }: BuddyProps): React.JSX.Element {
  const { scene, animations } = useGLTF(MODEL_URL);
  const clips = useMemo(() => {
    const source = animations.find((clip) => clip.name === IDLE_SOURCE_CLIP);
    return source ? [...animations, poseClip(source, CLIPS.idle, IDLE_POSE_SECONDS)] : animations;
  }, [animations]);
  const { actions } = useAnimations(clips, scene);
  const activity = useActivityStore((s) => activityOf(s.sessions));
  const working = activity !== 'idle';
  const waiting = activity === 'waiting';
  const body = useRef<Group>(null);
  const head = useRef<Object3D>(null);
  const raiseBones = useRef<RaiseBones>({});
  const raiseWeight = useRef(0);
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

  useEffect(() => {
    const action = actions[working ? CLIPS.working : CLIPS.idle];
    action?.reset().fadeIn(FADE_SECONDS).play();
    return () => {
      action?.fadeOut(FADE_SECONDS);
    };
  }, [actions, working]);

  // 클립이 바뀌는 동안 캐릭터도 좌판 높이로 부드럽게 오르내린다. 서 있을 때는 발을 기준으로 살짝 늘었다 줄어 숨 쉬는 것처럼 보인다
  useFrame(({ clock, camera, size }, delta) => {
    if (head.current) {
      // 머리 위 점을 화면 픽셀 좌표로 바꿔 넘긴다
      bubblePoint.setFromMatrixPosition(head.current.matrixWorld).project(camera);
      onHeadMove(((bubblePoint.x + 1) / 2) * size.width, ((1 - bubblePoint.y) / 2) * size.height);
    }
    if (!body.current) return;
    const target = working ? SEATED_LIFT : 0;
    body.current.position.y = MathUtils.damp(body.current.position.y, target, LIFT_DAMPING, delta);
    body.current.scale.y = working
      ? 1
      : 1 + BREATH_AMPLITUDE * Math.sin(clock.elapsedTime * BREATH_SPEED);

    // 애니메이션이 뼈를 움직인 뒤(useAnimations의 useFrame이 먼저 돈다) 손 든 자세를 덮어쓴다
    raiseWeight.current = MathUtils.damp(
      raiseWeight.current,
      waiting ? 1 : 0,
      RAISE_DAMPING,
      delta,
    );
    if (raiseWeight.current > 0.001) {
      camera.getWorldDirection(toCamera).negate();
      body.current.getWorldQuaternion(bodyWorld);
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
      {working && (
        // 의자를 불러오는 동안 캐릭터까지 사라지지 않게 따로 감싼다
        <Suspense fallback={null}>
          <Chair />
          <Desk />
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
useGLTF.preload(CHAIR_URL);
useGLTF.preload(DESK_URL);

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
