import { Suspense, useDeferredValue, useEffect, useLayoutEffect, useRef } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { Texture, type Group, type Material, type Mesh, type Object3D } from 'three';
import type { Level } from '@renderer/shared/lib/level';
import { Furniture } from './Furniture';
import { RoomStage } from './RoomStage';

/** 바뀔 때만 그리는 장면은 WebGL 컨텍스트를 잃었다가 되찾으면 빈 화면으로 남으므로 다시 그린다. */
function RedrawOnRestore(): null {
  const canvas = useThree((s) => s.gl.domElement);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const redraw = (): void => invalidate();
    canvas.addEventListener('webglcontextrestored', redraw);
    return () => canvas.removeEventListener('webglcontextrestored', redraw);
  }, [canvas, invalidate]);
  return null;
}

type RoomPreviewProps = {
  readonly level: Level;
};

/** 메시의 geometry, 재질, 텍스처를 GPU에서 내린다. 객체는 그대로 남아 다시 그리면 다시 올라간다. */
function releaseGpu(mesh: Mesh): void {
  mesh.geometry.dispose();
  const materials: readonly Material[] = Array.isArray(mesh.material)
    ? mesh.material
    : [mesh.material];
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value instanceof Texture) value.dispose();
    }
    material.dispose();
  }
}

function meshesIn(root: Object3D): readonly Mesh[] {
  const found: Mesh[] = [];
  root.traverse((child) => {
    if ((child as Mesh).isMesh) found.push(child as Mesh);
  });
  return found;
}

/**
 * 미리보기의 책상과 의자. 모델은 useGLTF 캐시에 남아 탭을 다시 열 때 또 쓰이는데,
 * 떼어 낼 때 GPU에서 내리지 않으면 모델이 이전 렌더러를 붙잡아 탭을 열 때마다 메모리에 쌓인다.
 */
function PreviewFurniture({ level }: RoomPreviewProps): React.JSX.Element {
  const opaque = useRef(1);
  const group = useRef<Group>(null);
  useLayoutEffect(() => {
    if (!group.current) return;
    const meshes = meshesIn(group.current);
    return () => meshes.forEach(releaseGpu);
  }, [level]);
  return (
    <group ref={group}>
      <Furniture level={level} opacity={opaque} />
    </group>
  );
}

/** 처음에는 모델을 다 읽은 뒤 방까지 한 번에 보인다. 레벨이 바뀌면 새 책상을 다 읽을 때까지 이전 책상을 보여 준다. */
function PreviewScene({ level }: RoomPreviewProps): React.JSX.Element {
  const shown = useDeferredValue(level);
  return (
    <Suspense fallback={null}>
      <RoomStage>
        <PreviewFurniture level={shown} />
      </RoomStage>
    </Suspense>
  );
}

/** 방에 레벨의 책상과 빈 의자를 놓은 미리보기. 마우스를 받지 않고, 바뀔 때만 다시 그린다. */
function RoomPreview({ level }: RoomPreviewProps): React.JSX.Element {
  return (
    <Canvas
      frameloop="demand"
      dpr={[1, 2]}
      shadows
      gl={{ alpha: true, antialias: true }}
      style={{ pointerEvents: 'none' }}
    >
      <RedrawOnRestore />
      <PreviewScene level={level} />
    </Canvas>
  );
}

export default RoomPreview;
