import { Suspense, useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { PerspectiveCamera, useAnimations, useGLTF } from '@react-three/drei';
import { Vector3, type Object3D, type PerspectiveCamera as Camera } from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { selectShownLevel, useLevelStore } from '@renderer/stores/levelStore';
import { useRecapStageStore } from '@renderer/stores/recapStageStore';
import {
  CHAIR,
  CHAIR_URL,
  CLIPS,
  DESK_FIT,
  DESK_MODELS,
  MODEL_URL,
  SEATED_HIPS_Z,
  SEATED_LIFT,
  TYPING_URL,
} from './buddyLayout';
import { placeDesk } from './domain/deskLayout';
import { aimBone } from './pose';

/**
 * 구도. video는 영상 창에서 가슴 위를 보여 주고, thumbnail은 썸네일 오른쪽에 얼굴을 크게 보여 준다.
 * distance는 카메라와 얼굴 사이 거리, lift는 카메라를 얼굴보다 높이는 정도, aimDown은 화면 가운데를 얼굴보다 내리는 정도다.
 */
const FRAMINGS = {
  video: { fov: 28, distance: 3.2, lift: 0.15, aimDown: 0.08 },
  thumbnail: { fov: 24, distance: 2.6, lift: 0.05, aimDown: 0.12 },
} as const;

export type StudioFraming = keyof typeof FRAMINGS;

/** 얼굴로 삼는 뼈. 머리 뼈는 목 쪽에 있어 얼굴 가운데보다 조금 낮다. */
const HEAD_BONE = 'mixamorigHead';
const NECK_BONE = 'mixamorigNeck';
/** 머리 뼈에서 얼굴 가운데까지 올리는 높이. */
const FACE_ABOVE_HEAD_BONE = 0.22;

/** Mixamo 머리는 로컬 +Z가 얼굴 앞이다. */
const FACE_FORWARD = new Vector3(0, 0, 1);
const WORLD_UP = new Vector3(0, 1, 0);

/** 캐릭터 옆에 돌려 놓은 책상에서 캐릭터 쪽 모서리의 x. 의자 오른쪽 끝에서 조금 띄워, 책상 깊이가 레벨마다 달라도 의자와 겹치지 않는다. */
const DESK_NEAR_X = CHAIR.halfWidth * CHAIR.scale + 0.03;

/** 말할 때 고개를 까딱이는 폭과 빠르기(라디안/초). */
const NOD_AMPLITUDE = 0.1;
const NOD_SPEED = 9;
/** 카메라가 얼굴을 따라가는 빠르기. 클수록 빨리 따라간다. */
const FOLLOW_DAMPING = 4;

const COLORS = {
  wall: '#f2d98a',
  floor: '#8a5a36',
  shelf: '#6b4a32',
  books: ['#c0392b', '#2e86c1', '#f4d03f', '#27ae60', '#8e44ad'],
} as const;

// 매 프레임 쓰는 값. 새로 만들지 않고 다시 쓴다
const face = new Vector3();
const toCamera = new Vector3();
const lookDir = new Vector3();

/** 뒤 벽과 바닥, 책장. 영상 속 방처럼 보이게 하는 배경이다. */
function Backdrop(): React.JSX.Element {
  return (
    <group>
      <mesh position={[0, 1.5, -0.9]} receiveShadow>
        <planeGeometry args={[6, 3]} />
        <meshStandardMaterial color={COLORS.wall} roughness={0.9} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[6, 4]} />
        <meshStandardMaterial color={COLORS.floor} roughness={0.8} />
      </mesh>
      {/* 화면 왼쪽 뒤 책장 */}
      <group position={[-0.95, 0, -0.75]}>
        <mesh position={[0, 0.9, 0]}>
          <boxGeometry args={[0.6, 1.8, 0.25]} />
          <meshStandardMaterial color={COLORS.shelf} />
        </mesh>
        {[0.45, 0.95, 1.45].map((y) =>
          COLORS.books.map((color, i) => (
            <mesh key={`${y}-${color}`} position={[-0.22 + i * 0.1, y + 0.14, 0.08]}>
              <boxGeometry args={[0.07, 0.28 - (i % 2) * 0.05, 0.16]} />
              <meshStandardMaterial color={color} />
            </mesh>
          )),
        )}
      </group>
    </group>
  );
}

/** 지금 레벨의 책상. 캐릭터 오른쪽 옆으로 돌려 놓아 얼굴을 가리지 않게 한다. */
function SideDesk(): React.JSX.Element {
  const info = DESK_MODELS[useLevelStore(selectShownLevel)];
  const desk = useGLTF(info.url);
  // 같은 창의 다른 장면이 원본을 쓰고 있을 수 있어 복제한다
  const model = useMemo(() => desk.scene.clone(), [desk.scene]);
  const { scale } = placeDesk(info, DESK_FIT);
  return (
    <primitive
      object={model}
      scale={scale}
      rotation={[0, -Math.PI / 2, 0]}
      // -90° 돌리면 모델의 +z 끝이 캐릭터 쪽(-x)으로 온다
      position={[DESK_NEAR_X + info.maxZ * scale, -info.minY * scale, 0.1]}
    />
  );
}

/** 앉은 캐릭터와 의자, 지금 레벨의 책상. 작은 창의 방과 같은 모델을 복제해 쓴다. */
function SeatedBuddy({
  camera,
  framing,
}: {
  readonly camera: React.RefObject<Camera | null>;
  readonly framing: StudioFraming;
}): React.JSX.Element {
  const buddy = useGLTF(MODEL_URL);
  const { animations: typingClips } = useGLTF(TYPING_URL);
  const chair = useGLTF(CHAIR_URL);
  // 같은 창의 다른 장면이 원본을 쓰고 있을 수 있어 복제한다. 뼈가 있는 모델은 SkeletonUtils로 복제해야 한다
  const model = useMemo(() => cloneSkinned(buddy.scene), [buddy.scene]);
  const chairModel = useMemo(() => chair.scene.clone(), [chair.scene]);
  const { actions } = useAnimations(typingClips, model);
  const bones = useRef<{ head?: Object3D; neck?: Object3D }>({});
  const target = useRef<Vector3 | undefined>(undefined);

  useEffect(() => {
    bones.current = {
      head: model.getObjectByName(HEAD_BONE),
      neck: model.getObjectByName(NECK_BONE),
    };
  }, [model]);

  useEffect(() => {
    const action = actions[CLIPS.working];
    action?.reset().play();
    return () => {
      action?.stop();
    };
  }, [actions]);

  useFrame(({ clock }, delta) => {
    const { head, neck } = bones.current;
    const cam = camera.current;
    if (!head || !cam) return;
    const { distance, lift, aimDown } = FRAMINGS[framing];

    // 앉은 클립이 노트북을 보는 자세라 고개를 카메라 쪽으로 돌린다. 말하는 동안에는 까딱인다
    const talking = framing === 'video' && useRecapStageStore.getState().talking;
    const nod = talking ? NOD_AMPLITUDE * Math.sin(clock.elapsedTime * NOD_SPEED) : 0;
    cam.getWorldPosition(toCamera);
    head.getWorldPosition(face);
    lookDir.copy(toCamera).sub(face).normalize().addScaledVector(WORLD_UP, nod).normalize();
    if (neck) aimBone(neck, FACE_FORWARD, lookDir, 0.5);
    aimBone(head, FACE_FORWARD, lookDir, 1);

    // 얼굴을 따라 카메라를 옮긴다. 처음에는 바로 맞추고 이후에는 부드럽게 따라간다
    head.getWorldPosition(face);
    face.y += FACE_ABOVE_HEAD_BONE;
    if (target.current === undefined) target.current = face.clone();
    else target.current.lerp(face, 1 - Math.exp(-FOLLOW_DAMPING * delta));
    const t = target.current;
    cam.position.set(t.x, t.y + lift, t.z + distance);
    cam.lookAt(t.x, t.y - aimDown, t.z);
  });

  return (
    <group>
      <primitive
        object={chairModel}
        scale={CHAIR.scale}
        position={[0, CHAIR.floorY * CHAIR.scale, SEATED_HIPS_Z - CHAIR.seatCenterZ * CHAIR.scale]}
      />
      {/* 레벨이 바뀌어 새 책상을 불러오는 동안 캐릭터와 의자까지 사라지지 않게 따로 감싼다 */}
      <Suspense fallback={null}>
        <SideDesk />
      </Suspense>
      <group position={[0, SEATED_LIFT, 0]}>
        <primitive object={model} />
      </group>
    </group>
  );
}

type Props = {
  readonly framing: StudioFraming;
};

/**
 * 하루 정리 영상의 스튜디오. 책상 앞 의자에 앉은 캐릭터를 정면에서 얼굴 중심으로 찍는다.
 * 썸네일 구도는 배경 없이 그려 썸네일의 파란 배경 위에 캐릭터만 얹는다.
 */
function RecapStudio({ framing }: Props): React.JSX.Element {
  const camera = useRef<Camera>(null);
  const studio = framing === 'video';
  return (
    <Canvas dpr={[1, 2]} shadows gl={{ antialias: true, alpha: !studio }}>
      <PerspectiveCamera
        ref={camera}
        makeDefault
        fov={FRAMINGS[framing].fov}
        position={[0, 1.2, 2.5]}
      />
      {studio && <color attach="background" args={[COLORS.wall]} />}
      <ambientLight intensity={studio ? 1.0 : 1.4} />
      <directionalLight position={[1.5, 3, 3]} intensity={1.8} castShadow />
      {/* 화면 오른쪽의 따뜻한 스탠드 불빛 */}
      <pointLight position={[1.2, 1.4, 0.2]} intensity={2} color="#ffcf7a" distance={4} />
      {studio && <Backdrop />}
      <Suspense fallback={null}>
        <SeatedBuddy camera={camera} framing={framing} />
      </Suspense>
    </Canvas>
  );
}

export default RecapStudio;
