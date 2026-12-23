import type { Detection } from '@renderer/types/bindings/Detection';
import CommandRow from './CommandRow';
import StatusRow from './StatusRow';
import StepSection from './StepSection';
import { toRows } from './domain/detectionView';
import { installGuide } from './domain/installGuide';
import { statusTone } from './domain/tone';

type Props = {
  readonly result?: Detection;
  readonly detecting: boolean;
  readonly canRedetect: boolean;
  readonly onRedetect: () => void;
  /** 셸 환경을 읽지 못했을 때의 안내. 없으면 undefined */
  readonly notice?: string;
};

/**
 * 감지 단계. 감지 결과를 에이전트와 실행 환경마다 한 줄씩 보여 주고 다시 감지 버튼을 둔다.
 * 셸 환경을 읽지 못했으면 그 안내를 함께 보여 준다(FR-AGENT-018).
 * 설치된 에이전트가 없으면 설치 명령을 안내한다. 다시 감지하는 동안에는 이전 결과의 안내를 그대로 둔다(FR-START-014).
 */
function DetectionStep({
  result,
  detecting,
  canRedetect,
  onRedetect,
  notice,
}: Props): React.JSX.Element {
  const guide = result && installGuide(result);
  return (
    <StepSection
      title="설치된 에이전트 감지"
      action={
        <button
          type="button"
          className="onboarding-chip"
          disabled={!canRedetect}
          onClick={onRedetect}
        >
          다시 감지
        </button>
      }
    >
      {detecting && <p className="onboarding-status">확인 중…</p>}
      {!detecting && notice && <p className="onboarding-note">{notice}</p>}
      {result && (
        <ul className="onboarding-rows">
          {toRows(result).map((row) => (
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
      {guide && (
        <div className="onboarding-guide">
          <p>터미널에서 아래 명령으로 쓸 에이전트를 설치한 뒤 다시 감지를 눌러 주세요.</p>
          {guide.items.map(({ agent, label, command, note }) => (
            <section key={agent} className="onboarding-guide-item">
              <h3>{label}</h3>
              {note && <p>{note}</p>}
              <CommandRow command={command} />
            </section>
          ))}
          {guide.stoppedNote && <p>{guide.stoppedNote}</p>}
        </div>
      )}
    </StepSection>
  );
}

export default DetectionStep;
