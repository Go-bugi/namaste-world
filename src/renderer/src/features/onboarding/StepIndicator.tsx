import {
  reachedSteps,
  type StepId,
  type StepIndicator as Indicator,
  type StepStatus,
} from './domain/stepper';

const STEP_LABEL: Record<StepId, string> = {
  shell: '셸 선택',
  detect: '감지',
  install: '훅 설치',
  select: '에이전트와 모델',
  login: '로그인 확인',
};

const STATUS_LABEL: Record<StepStatus, string> = {
  pending: '대기',
  running: '진행 중',
  done: '완료',
};

type Props = { readonly items: readonly Indicator[]; readonly current: StepId };

/**
 * 단계 표시줄. 단계마다 가는 막대 하나를 두고 진행 막대처럼 지금 단계까지만 칠한다.
 * 뒤 단계의 일이 먼저 끝났어도 칠하지 않는다. 오른쪽에 지금 단계 번호를 적고,
 * 단계 이름과 진행 상태는 화면 읽기 프로그램에만 읽힌다.
 */
function StepIndicator({ items, current }: Props): React.JSX.Element {
  const reached = reachedSteps(
    items.map((item) => item.id),
    current,
  );
  return (
    <div className="onboarding-progress">
      <ol className="onboarding-stepper">
        {items.map((item) => (
          <li
            key={item.id}
            data-reached={reached.includes(item.id) || undefined}
            aria-current={item.id === current ? 'step' : undefined}
          >
            <span className="onboarding-sr-only">
              {STEP_LABEL[item.id]}, {STATUS_LABEL[item.status]}
            </span>
          </li>
        ))}
      </ol>
      {reached.length > 0 && (
        <span className="onboarding-progress-count" aria-hidden="true">
          {reached.length} / {items.length}
        </span>
      )}
    </div>
  );
}

export default StepIndicator;
