import { agentLabel } from '@renderer/shared/lib/agentLabels';
import type { LevelProgress } from '@renderer/types/bindings/LevelProgress';
import type { Selection } from '@renderer/types/bindings/Selection';
import type { UsageStatus } from '@renderer/types/bindings/UsageStatus';
import PreviewSlot from './PreviewSlot';
import { levelView, modelLabel, usageView } from './statusView';
import { useStatus } from './useStatus';

type StatusPanelProps = {
  /** 받은 레벨(1~5)의 방 미리보기를 만든다. */
  readonly renderRoom: (level: number) => React.ReactNode;
};

/** 상태 탭. 레벨과 경험치, 방 미리보기, 토큰 사용량, 고른 에이전트와 모델을 보여 준다. */
function StatusPanel({ renderRoom }: StatusPanelProps): React.JSX.Element {
  const { level, usage, selection } = useStatus();
  return (
    <main className="status">
      {level !== undefined && <LevelSection progress={level} />}
      <PreviewSlot level={level?.level}>
        {level !== undefined && renderRoom(level.level)}
      </PreviewSlot>
      {usage !== undefined && <UsageSection usage={usage} />}
      {selection !== undefined && <SelectionSection selection={selection} />}
    </main>
  );
}

function LevelSection({ progress }: { readonly progress: LevelProgress }): React.JSX.Element {
  const view = levelView(progress);
  return (
    <section className="status-section" aria-label="레벨과 경험치">
      <div className="status-level">
        <strong>{view.level}</strong>
        <span className="status-xp">
          경험치 <b>{view.xp}</b>
          {view.isMax ? ` · ${view.nextLabel}` : ` / ${view.nextLabel}`}
        </span>
      </div>
      <div
        className="status-bar"
        role="progressbar"
        aria-label={view.isMax ? view.nextLabel : '다음 레벨까지'}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={view.percent}
      >
        <div style={{ width: `${view.percent}%` }} />
      </div>
    </section>
  );
}

function UsageSection({ usage }: { readonly usage: UsageStatus }): React.JSX.Element {
  const view = usageView(usage);
  return (
    <section className="status-section">
      <h2>토큰</h2>
      <table className="status-usage">
        <thead>
          <tr>
            <th scope="col">
              <span className="onboarding-sr-only">에이전트</span>
            </th>
            <th scope="col">오늘</th>
            <th scope="col">누적</th>
          </tr>
        </thead>
        <tbody>
          <tr className="status-usage-total">
            <th scope="row">전체</th>
            <td>{view.today}</td>
            <td>{view.total}</td>
          </tr>
          {view.rows.map((row) => (
            <tr key={row.agent}>
              <th scope="row">
                {row.label}
                {row.note !== undefined && <small>{row.note}</small>}
              </th>
              <td>{row.today}</td>
              <td>{row.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="status-hint">앱이 켜져 있는 동안 쓴 토큰만 세요</p>
    </section>
  );
}

function SelectionSection({ selection }: { readonly selection: Selection }): React.JSX.Element {
  return (
    <section className="status-section">
      <h2>에이전트</h2>
      <dl className="status-selection">
        <dt>{agentLabel(selection.agent)}</dt>
        <dd>{modelLabel(selection.model)}</dd>
      </dl>
    </section>
  );
}

export default StatusPanel;
