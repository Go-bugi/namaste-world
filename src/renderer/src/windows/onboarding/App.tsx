import { lazy } from 'react';
import Onboarding from '@renderer/features/onboarding/Onboarding';
import SetupTabs from '@renderer/features/setup-tabs/SetupTabs';
import StatusPanel from '@renderer/features/status/StatusPanel';
import { toLevel } from '@renderer/shared/lib/level';

// three가 커서 상태 탭을 볼 때만 불러온다
const RoomPreview = lazy(() => import('@renderer/scene/RoomPreview'));

const renderRoom = (level: number): React.ReactNode => <RoomPreview level={toLevel(level)} />;

/** 시작 설정 창. 시작 설정을 마친 적이 있으면 상태 탭도 보여 준다. */
function App(): React.JSX.Element {
  return <SetupTabs setup={<Onboarding />} status={<StatusPanel renderRoom={renderRoom} />} />;
}

export default App;
