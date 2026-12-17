import { useLayoutEffect } from 'react';
import { MeshStandardMaterial, type Object3D, type Texture } from 'three';

/** 모델 재질에서 줄인 판을 제한할 텍스처 속성. */
const TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
] as const;

type SizedImage = CanvasImageSource & { readonly width: number; readonly height: number };

/** GLTFLoader가 텍스처에 넣는 이미지인지 본다. Safari 15 미만에는 ImageBitmap이 없어 먼저 확인한다. */
function isSizedImage(image: unknown): image is SizedImage {
  return (
    image instanceof HTMLImageElement ||
    image instanceof HTMLCanvasElement ||
    (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap)
  );
}

/** 이미지를 가로세로 절반으로 줄인다. 정확히 절반이라 쌍선형 보간이 2×2 픽셀 평균과 같다. */
function halve(image: SizedImage): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(image.width / 2));
  canvas.height = Math.max(1, Math.floor(image.height / 2));
  canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function limitTexture(texture: Texture): void {
  if (texture.userData.mipmapsLimited === true || !isSizedImage(texture.image)) return;
  // 판을 직접 넘기면 three.js는 mipmap을 만들지 않고 넘긴 개수만큼만 GPU에 올린다.
  // 각 판을 texImage2D에 그대로 넘겨 이미지도 받지만, 타입 선언은 캔버스로만 좁혀 있다
  texture.mipmaps = [texture.image, halve(texture.image)] as HTMLCanvasElement[];
  texture.generateMipmaps = false;
  texture.userData.mipmapsLimited = true;
  texture.needsUpdate = true;
}

/**
 * 모델 텍스처의 줄인 판(mipmap)을 원본과 절반 크기 두 장으로 제한한다. 화면에 처음 그리기 전에 불러야 한다.
 * AI로 만든 모델은 텍스처 조각이 틈 없이 붙어 있어, 더 작은 판에서는 옆 조각 색이 섞여 조각 경계를 따라
 * 밝은 선이 생긴다. 작은 창에 작게 그릴수록 작은 판을 써서 더 잘 보인다.
 */
export function limitMipmaps(root: Object3D): void {
  root.traverse((object) => {
    if (!('material' in object)) return;
    const materials: unknown[] = Array.isArray(object.material)
      ? object.material
      : [object.material];
    for (const material of materials) {
      if (!(material instanceof MeshStandardMaterial)) continue;
      for (const key of TEXTURE_KEYS) {
        const texture = material[key];
        if (texture) limitTexture(texture);
      }
    }
  });
}

/** 모델을 처음 그리기 전에 limitMipmaps를 적용한다. 레이아웃 Effect는 R3F가 다음 프레임을 그리기 전에 돈다. */
export function useLimitedMipmaps(root: Object3D): void {
  useLayoutEffect(() => limitMipmaps(root), [root]);
}
