import type { StepId, StepIndicator as Indicator, StepStatus } from './domain/stepper';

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

type Props = { readonly items: readonly Indicator[] };

/**
 * 단계 표시줄. 단계마다 가는 막대 하나를 두고 진행 막대처럼 지금 단계까지만 칠한다.
 * 뒤 단계의 일이 먼저 끝났어도 칠하지 않는다. 오른쪽에 지금 단계 번호를 적고,
 * 단계 이름과 진행 상태는 화면 읽기 프로그램에만 읽힌다.
 */
function StepIndicator({ items }: Props): React.JSX.Element {
  const currentIndex = items.findIndex((item) => item.current);
  return (
    <div className="onboarding-progress">
      <ol className="onboarding-stepper">
        {items.map((item, index) => (
          <li
            key={item.id}
            data-reached={index <= currentIndex || undefined}
            aria-current={item.current ? 'step' : undefined}
          >
            <span className="onboarding-sr-only">
              {STEP_LABEL[item.id]}, {STATUS_LABEL[item.status]}
            </span>
          </li>
        ))}
      </ol>
      {currentIndex >= 0 && (
        <span className="onboarding-progress-count" aria-hidden="true">
          {currentIndex + 1} / {items.length}
        </span>
      )}
    </div>
  );
}

export default StepIndicator;
