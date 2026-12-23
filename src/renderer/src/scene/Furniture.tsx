import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import type { Material, Mesh, Object3D } from 'three';
import type { Level } from '@renderer/shared/lib/level';
import {
  BUDDY_ROOM_X,
  BUDDY_ROOM_Z,
  BUDDY_SCALE,
  CHAIR,
  CHAIR_URL,
  DESKS,
  SEATED_HIPS_Z,
} from './buddyLayout';
import type { DeskPlacement } from './domain/deskLayout';
import { useLimitedMipmaps } from './mipmap';

/** 이 불투명도보다 옅으면 그림자를 드리우지 않는다. 거의 사라진 가구의 그림자만 남지 않게 한다. */
const FURNITURE_SHADOW_OPACITY = 0.5;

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
  // 첫 프레임부터 맞추도록 그리기 전에 모은다. 바뀔 때만 그리는 장면은 첫 프레임이 그대로 남는다
  useLayoutEffect(() => {
    const found: Mesh[] = [];
    object.traverse((child) => {
      if ((child as Mesh).isMesh) found.push(child as Mesh);
    });
    meshes.current = found;
  }, [object]);
  useFrame(() => applyOpacity(meshes.current, opacity.current));
}

type OpacityProps = {
  /** 0이면 보이지 않고 1이면 불투명하다. 매 프레임 읽는다. */
  readonly opacity: RefObject<number>;
};

type DeskProps = OpacityProps & {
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
      scale={[...placement.scale]}
      rotation={[0, Math.PI, 0]}
      position={[...placement.position]}
    />
  );
}

/** 의자. 바닥이 y=0에 닿고 좌판 가운데가 캐릭터 엉덩이 아래에 오도록 옮긴다. */
function Chair({ opacity }: OpacityProps): React.JSX.Element {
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

type FurnitureProps = OpacityProps & {
  readonly level: Level;
};

/** 레벨의 책상과 의자. 방 좌표에서 작은 창과 같은 자리에 놓인다. */
export function Furniture({ level, opacity }: FurnitureProps): React.JSX.Element {
  const { url, desk, seat } = DESKS[level];
  return (
    <group position={[BUDDY_ROOM_X, 0, BUDDY_ROOM_Z]} scale={BUDDY_SCALE}>
      <group position={[seat.x, 0, seat.z]}>
        <Chair opacity={opacity} />
        <Desk url={url} placement={desk} opacity={opacity} />
      </group>
    </group>
  );
}
