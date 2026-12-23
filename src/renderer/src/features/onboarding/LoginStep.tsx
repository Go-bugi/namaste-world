import { agentLabel } from '@renderer/shared/lib/agentLabels';
import type { AgentChoice } from './domain/selection';
import { canRecheck, loginGuide, loginStatusLabel, type LoginState } from './domain/login';
import CommandRow from './CommandRow';
import StepSection from './StepSection';
import { loginTone } from './domain/tone';

type Props = {
  readonly choice: AgentChoice;
  readonly state: LoginState;
  readonly onRecheck: () => void;
};

/** 로그인 확인 단계. 고른 에이전트의 로그인 상태를 보여 주고, 로그인 안 됨이면 터미널에서 실행할 명령을 보여 준다. */
function LoginStep({ choice, state, onRecheck }: Props): React.JSX.Element {
  const status = state.kind === 'checked' && state.key === choice.key ? state.status : undefined;
  const guide =
    status === undefined
      ? undefined
      : loginGuide(choice.agent, choice.environment, status, choice.source);

  return (
    <StepSection
      title="로그인 확인"
      action={
        <button
          type="button"
          className="onboarding-chip"
          disabled={!canRecheck(state)}
          onClick={onRecheck}
        >
          다시 확인
        </button>
      }
    >
      <ul className="onboarding-rows">
        <li className="onboarding-row">
          <div className="onboarding-row-head">
            <span className="onboarding-row-title">{choice.label}</span>
            <span className="onboarding-row-status" data-tone={loginTone(status)}>
              {status === undefined ? '확인 중…' : loginStatusLabel(status)}
            </span>
          </div>
        </li>
      </ul>
      {guide && (
        <div className="onboarding-guide">
          {guide.install && (
            <>
              <p>
                터미널에서 쓸 {agentLabel(choice.agent)}가 필요합니다. 먼저 아래 명령으로 설치해
                주세요.
              </p>
              <CommandRow key={guide.install.command} command={guide.install.command} />
            </>
          )}
          <p>{guide.where}에서 아래 명령을 실행해 로그인한 뒤 다시 확인을 눌러 주세요.</p>
          <CommandRow key={guide.command} command={guide.command} />
          {guide.install && <p>{guide.install.retryNote}</p>}
        </div>
      )}
    </StepSection>
  );
}

export default LoginStep;
