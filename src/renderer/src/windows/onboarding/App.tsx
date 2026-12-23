import Onboarding from '@renderer/features/onboarding/Onboarding';
import SetupTabs from '@renderer/features/setup-tabs/SetupTabs';
import StatusPanel from '@renderer/features/status/StatusPanel';

/** 시작 설정 창. 시작 설정을 마친 적이 있으면 상태 탭도 보여 준다. */
function App(): React.JSX.Element {
  return <SetupTabs setup={<Onboarding />} status={<StatusPanel />} />;
}

export default App;
