import { wallPieces, type Box, type Opening } from './domain/wallPieces';

/** 벽 높이와 두께, 바닥 두께. 캐릭터 키가 1.7이다. */
const WALL_HEIGHT = 2.1;
const WALL_THICKNESS = 0.05;
const FLOOR_THICKNESS = 0.06;
const BASEBOARD_HEIGHT = 0.06;

/** 창문 크기와 위치. 오른쪽 벽 가운데에서 조금 바깥쪽에 둔다. */
const WINDOW = {
  /** 방 가운데 기준, 벽을 따라 잰 창문 가운데 위치. 양수면 화면 오른쪽(방 앞쪽)이다. */
  centerX: 0.25,
  bottom: 0.95,
  width: 0.85,
  height: 0.75,
  frame: 0.04,
} as const;

const COLORS = {
  floor: '#c8955f',
  wall: '#fff3e0',
  baseboard: '#a8744a',
  frame: '#8a5a36',
  glass: '#bfe3ff',
} as const;

/** 창문 틀과 가운데 십자 창살, 반투명 유리. */
function WindowFrame({ opening }: { readonly opening: Opening }): React.JSX.Element {
  const { centerX, bottom, width, height } = opening;
  const f = WINDOW.frame;
  const depth = WALL_THICKNESS + 0.03;
  const midY = bottom + height / 2;
  const bars: readonly Box[] = [
    { x: centerX, y: bottom, width: width + f, height: f },
    { x: centerX, y: bottom + height, width: width + f, height: f },
    { x: centerX - width / 2, y: midY, width: f, height: height + f },
    { x: centerX + width / 2, y: midY, width: f, height: height + f },
    { x: centerX, y: midY, width: f / 2, height },
    { x: centerX, y: midY, width, height: f / 2 },
  ];
  return (
    <group>
      {bars.map((bar, i) => (
        <mesh key={i} position={[bar.x, bar.y, 0]} castShadow receiveShadow>
          <boxGeometry args={[bar.width, bar.height, depth]} />
          <meshStandardMaterial color={COLORS.frame} roughness={0.7} />
        </mesh>
      ))}
      <mesh position={[centerX, midY, 0]}>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial color={COLORS.glass} transparent opacity={0.25} roughness={0.1} />
      </mesh>
    </group>
  );
}

type WallProps = {
  readonly position: readonly [number, number, number];
  readonly rotationY: number;
  readonly length: number;
  readonly opening?: Opening;
};

/** 벽 한 장과 아래쪽 걸레받이. 벽의 안쪽 면이 +z를 본다. opening이 있으면 그 자리에 창문을 낸다. */
function Wall({ position, rotationY, length, opening }: WallProps): React.JSX.Element {
  return (
    <group position={[...position]} rotation={[0, rotationY, 0]}>
      {wallPieces(length, WALL_HEIGHT, opening).map((piece, i) => (
        <mesh key={i} position={[piece.x, piece.y, 0]} receiveShadow>
          <boxGeometry args={[piece.width, piece.height, WALL_THICKNESS]} />
          <meshStandardMaterial color={COLORS.wall} roughness={0.9} />
        </mesh>
      ))}
      <mesh position={[0, BASEBOARD_HEIGHT / 2, WALL_THICKNESS]} receiveShadow>
        <boxGeometry args={[length, BASEBOARD_HEIGHT, WALL_THICKNESS]} />
        <meshStandardMaterial color={COLORS.baseboard} roughness={0.8} />
      </mesh>
      {opening && <WindowFrame opening={opening} />}
    </group>
  );
}

type RoomProps = {
  /** 벽 안쪽 바닥 한 변의 길이. 바닥 윗면이 y=0이고 가운데가 원점이다. */
  readonly size: number;
};

/**
 * 바닥과 벽 두 장으로 된 방 구석. 왼쪽 벽은 x=-size/2, 오른쪽 벽은 z=-size/2에 서고 +x, +z 쪽 두 면은 열려 있다.
 * 오른쪽 벽에는 창문이 있다.
 */
function Room({ size }: RoomProps): React.JSX.Element {
  const half = size / 2;
  // 오른쪽 벽은 두께만큼 길고 가운데가 -두께/2로 옮겨져 있어, 방 기준 위치를 벽 기준으로 바꾼다
  const rightWallOpening: Opening = {
    centerX: WINDOW.centerX + WALL_THICKNESS / 2,
    bottom: WINDOW.bottom,
    width: WINDOW.width,
    height: WINDOW.height,
  };
  return (
    <group>
      {/* 바닥판을 벽 두께만큼 넓혀 벽 아래까지 깐다. 열린 쪽 끝에서 벽이 바닥판 옆에 떠 보이지 않는다 */}
      <mesh
        position={[-WALL_THICKNESS / 2, -FLOOR_THICKNESS / 2, -WALL_THICKNESS / 2]}
        receiveShadow
      >
        <boxGeometry args={[size + WALL_THICKNESS, FLOOR_THICKNESS, size + WALL_THICKNESS]} />
        <meshStandardMaterial color={COLORS.floor} roughness={0.85} />
      </mesh>
      {/* 오른쪽 벽을 두께만큼 길게 해 두 벽이 만나는 모서리에 틈이 생기지 않게 한다 */}
      <Wall
        position={[-WALL_THICKNESS / 2, 0, -half - WALL_THICKNESS / 2]}
        rotationY={0}
        length={size + WALL_THICKNESS}
        opening={rightWallOpening}
      />
      <Wall position={[-half - WALL_THICKNESS / 2, 0, 0]} rotationY={Math.PI / 2} length={size} />
    </group>
  );
}

export default Room;
