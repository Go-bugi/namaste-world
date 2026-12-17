import type { StatusTone } from './domain/tone';

type Props = {
  /** 에이전트 이름 */
  readonly title: string;
  /** 실행 환경 이름 */
  readonly meta: string;
  readonly status: string;
  readonly tone: StatusTone;
  /** 버전과 경로, 실패 이유 같은 덧붙임 문구. 없으면 undefined */
  readonly detail?: string;
};

/** 감지와 훅 설치 결과의 한 줄. 왼쪽에 에이전트와 실행 환경, 오른쪽에 상태를 두고 그 아래에 덧붙임 문구를 둔다. */
function StatusRow({ title, meta, status, tone, detail }: Props): React.JSX.Element {
  return (
    <li className="onboarding-row">
      <div className="onboarding-row-head">
        <span className="onboarding-row-title">{title}</span>
        <span className="onboarding-row-meta">{meta}</span>
        <span className="onboarding-row-status" data-tone={tone}>
          {status}
        </span>
      </div>
      {detail && <p className="onboarding-row-detail">{detail}</p>}
    </li>
  );
}

export default StatusRow;
