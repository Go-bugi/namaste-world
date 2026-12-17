import { lazy, Suspense } from 'react';
import LevelPicker from '@renderer/dev/LevelPicker';
import { useHookActivity } from '@renderer/features/hook-activity/useHookActivity';
import LevelBadge from '@renderer/features/level/LevelBadge';
import { useLevelSync } from '@renderer/features/level/useLevelSync';
import Recap from '@renderer/features/recap/Recap';
import WindowDragArea from '@renderer/features/window-drag/WindowDragArea';

// three가 커서 첫 화면 번들과 분리한다
const BuddyScene = lazy(() => import('@renderer/scene/BuddyScene'));
const RecapStudio = lazy(() => import('@renderer/scene/RecapStudio'));

/**
 * 작은 창. 끌어 옮길 수 있는 투명한 영역 위에 캐릭터와 레벨을 두고, 그 위에 퇴근 흐름(버튼, 영상 썸네일)을 겹친다.
 * 개발 빌드에서는 레벨 표시 아래에 레벨별 책상을 확인하는 임시 버튼을 둔다.
 */
function App(): React.JSX.Element {
  useHookActivity();
  useLevelSync();

  return (
    <WindowDragArea>
      <Suspense fallback={<div className="test-scene-loading">불러오는 중…</div>}>
        <BuddyScene />
      </Suspense>
      <LevelBadge />
      {import.meta.env.DEV && <LevelPicker />}
      <Recap
        thumbnailFace={
          <Suspense fallback={null}>
            <RecapStudio framing="thumbnail" />
          </Suspense>
        }
      />
    </WindowDragArea>
  );
}

export default App;
