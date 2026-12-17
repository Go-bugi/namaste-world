import { lazy, Suspense } from 'react';
import { recapSample } from '@renderer/dev/recapSample';
import { useLevelSync } from '@renderer/features/level/useLevelSync';
import RecapScreen from '@renderer/features/recap/RecapScreen';
import { useRecapVideo } from '@renderer/features/recap/useRecapVideo';

// three가 커서 첫 화면 번들과 분리한다
const RecapStudio = lazy(() => import('@renderer/scene/RecapStudio'));

/** 개발 서버를 브라우저로 열었을 때만 예시 영상을 쓴다. */
const fallback = import.meta.env.DEV ? recapSample : undefined;

/** 영상 창. 스튜디오 3D 위에 자막과 재생 조작을 겹친다. 스튜디오 책상이 지금 레벨을 따르도록 레벨도 받는다. */
function App(): React.JSX.Element {
  useLevelSync();
  const shown = useRecapVideo(fallback);
  return (
    <div className="recap-window">
      <Suspense fallback={<div className="recap-center-note">스튜디오 준비 중…</div>}>
        <RecapStudio framing="video" />
      </Suspense>
      {shown === undefined ? null : <RecapScreen key={shown.take} video={shown.video} />}
    </div>
  );
}

export default App;
