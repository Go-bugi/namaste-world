import type { HookInstallation } from '@renderer/types/bindings/HookInstallation';
import StatusRow from './StatusRow';
import StepSection from './StepSection';
import { toInstallRows } from './domain/installView';
import { statusTone } from './domain/tone';

type Props = {
  readonly installation?: HookInstallation;
  readonly installing: boolean;
  readonly onReinstall: () => void;
};

/** 훅 설치 단계. 설치 결과를 에이전트와 실행 환경마다 보여 주고 다시 설치 버튼을 둔다. 설치 중에는 버튼이 꺼진다. */
function InstallStep({ installation, installing, onReinstall }: Props): React.JSX.Element {
  return (
    <StepSection
      title="훅 설치"
      action={
        <button
          type="button"
          className="onboarding-chip"
          disabled={installing}
          onClick={onReinstall}
        >
          다시 설치
        </button>
      }
    >
      {installing && <p className="onboarding-status">설치 중…</p>}
      {installation && (
        <ul className="onboarding-rows">
          {toInstallRows(installation).map((row) => (
            <StatusRow
              key={row.key}
              title={row.agentLabel}
              meta={row.environmentLabel}
              status={row.statusLabel}
              tone={statusTone(row.statusLabel)}
              {...(row.detail === undefined ? {} : { detail: row.detail })}
            />
          ))}
        </ul>
      )}
    </StepSection>
  );
}

export default InstallStep;
