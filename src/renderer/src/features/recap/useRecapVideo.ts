import { useEffect, useState } from 'react';
import { api } from '@renderer/api';
import type { RecapVideo } from '@renderer/types/bindings/RecapVideo';

/** 영상 창에 보여 줄 영상. `take`는 새 영상이 올 때마다 1씩 늘어 재생을 처음부터 다시 시작하는 데 쓴다. */
export type ShownVideo = { readonly video: RecapVideo; readonly take: number };

/**
 * 영상 창이 보여 줄 영상. 열릴 때 마지막 영상을 읽고, 그 뒤로는 새 영상 이벤트를 따른다.
 * `fallback`은 Tauri 없이 개발 서버로 열었을 때 보여 줄 영상이다.
 */
export function useRecapVideo(fallback?: RecapVideo): ShownVideo | undefined {
  const [shown, setShown] = useState<ShownVideo | undefined>(undefined);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const show = (video: RecapVideo): void =>
      setShown((current) => ({ video, take: (current?.take ?? 0) + 1 }));
    void api.getRecapVideo().match(
      (video) => {
        if (!disposed && video !== undefined) show(video);
      },
      () => {
        if (!disposed && fallback !== undefined) show(fallback);
      },
    );
    void api
      .onRecapVideo(show)
      .map((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .mapErr((e) => console.error('영상 이벤트 구독 실패', e));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [fallback]);

  return shown;
}
