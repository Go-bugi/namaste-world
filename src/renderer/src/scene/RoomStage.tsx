import type { ReactNode } from 'react';
import { useThree } from '@react-three/fiber';
import { OrthographicCamera } from '@react-three/drei';
import { ROOM_SIZE } from './buddyLayout';
import Room from './Room';

/**
 * 방을 돌린 각도. -45° 돌려 두 벽이 만나는 모서리가 화면 안쪽 가운데에 오게 한다.
 * 캐릭터와 가구도 같은 그룹에 넣어, 캐릭터는 방의 +z(화면 왼쪽 앞)를 본다.
 */
const ROOM_ROTATION_Y = -Math.PI / 4;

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

type RoomStageProps = {
  readonly children?: ReactNode;
};

/** Canvas 안에 놓는 카메라, 조명, 방. children은 방 가운데 바닥이 원점인 방 좌표에 놓인다. */
export function RoomStage({ children }: RoomStageProps): React.JSX.Element {
  return (
    <>
      <CameraRig />
      <ambientLight intensity={1.1} />
      <directionalLight
        position={[1, 4, 4]}
        intensity={2}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-bias={-0.0005}
      />
      <group position={[ROOM_CENTER_X, FLOOR_Y, ROOM_CENTER_Z]} rotation={[0, ROOM_ROTATION_Y, 0]}>
        <Room size={ROOM_SIZE} />
        {children}
      </group>
    </>
  );
}
