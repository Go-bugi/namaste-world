import { lazy, Suspense } from 'react';
import { useHookActivity } from '@renderer/features/hook-activity/useHookActivity';
import LevelPicker from '@renderer/features/level-picker/LevelPicker';
import WindowDragArea from '@renderer/features/window-drag/WindowDragArea';

// three가 커서 첫 화면 번들과 분리한다
const BuddyScene = lazy(() => import('@renderer/scene/BuddyScene'));

/** 작은 창. 끌어 옮길 수 있는 투명한 영역 위에 캐릭터를 둔다. */
function App(): React.JSX.Element {
  useHookActivity();

  return (
    <WindowDragArea>
      <Suspense fallback={<div className="test-scene-loading">불러오는 중…</div>}>
        <BuddyScene />
      </Suspense>
      <LevelPicker />
    </WindowDragArea>
  );
}

export default App;
