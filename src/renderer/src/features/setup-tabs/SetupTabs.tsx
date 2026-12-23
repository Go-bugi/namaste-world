import { useRef } from 'react';
import { SETUP_TABS, tabForKey, type SetupTab } from './tabs';
import { useSetupTabs } from './useSetupTabs';

const TAB_LABELS: Readonly<Record<SetupTab, string>> = { setup: '설정', status: '상태' };

type Props = {
  /** 설정 탭의 내용. 다른 탭을 봐도 없애지 않고 가리기만 해 진행하던 단계와 작업을 지킨다. */
  readonly setup: React.ReactNode;
  /** 상태 탭의 내용. 탭을 고를 때 만든다. */
  readonly status: React.ReactNode;
};

/** 시작 설정 창의 틀. 시작 설정을 마친 적이 있으면 위쪽에 탭 줄을 보여 준다. */
function SetupTabs({ setup, status }: Props): React.JSX.Element {
  const { tabs, select } = useSetupTabs();
  const buttons = useRef<Partial<Record<SetupTab, HTMLButtonElement | null>>>({});
  const tab = tabs?.tab;
  const hasTabRow = tabs?.visible === true;

  const onKeyDown = (event: React.KeyboardEvent): void => {
    const target = tab === undefined ? undefined : tabForKey(tab, event.key);
    if (target === undefined) return;
    event.preventDefault();
    select(target);
    buttons.current[target]?.focus();
  };

  const panelProps = (id: SetupTab): React.HTMLAttributes<HTMLDivElement> =>
    hasTabRow
      ? { id: `setup-panel-${id}`, role: 'tabpanel', 'aria-labelledby': `setup-tab-${id}` }
      : {};

  return (
    <div className="setup-window">
      {hasTabRow && (
        <div className="setup-tabs" role="tablist" aria-label="창 탭" onKeyDown={onKeyDown}>
          {SETUP_TABS.map((id) => (
            <button
              key={id}
              ref={(element) => {
                buttons.current[id] = element;
              }}
              type="button"
              role="tab"
              id={`setup-tab-${id}`}
              aria-selected={id === tab}
              aria-controls={`setup-panel-${id}`}
              tabIndex={id === tab ? 0 : -1}
              onClick={() => select(id)}
            >
              {TAB_LABELS[id]}
            </button>
          ))}
        </div>
      )}
      <div className="setup-panel" hidden={tab !== 'setup'} {...panelProps('setup')}>
        {setup}
      </div>
      {hasTabRow && (
        <div className="setup-panel" hidden={tab !== 'status'} {...panelProps('status')}>
          {tab === 'status' && status}
        </div>
      )}
    </div>
  );
}

export default SetupTabs;
