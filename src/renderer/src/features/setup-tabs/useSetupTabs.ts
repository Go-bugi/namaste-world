import { useEffect, useState } from 'react';
import { api } from '@renderer/api';
import { hasTabs, initialTab, type SetupTab } from './tabs';

/** 탭 줄이 있는지와 골라진 탭. */
type Tabs = { readonly visible: boolean; readonly tab: SetupTab };

const WITHOUT_TABS: Tabs = { visible: false, tab: 'setup' };

/**
 * 시작 설정 창의 탭 상태. 창이 열리거나 숨었다가 다시 보일 때마다 처음 보일 탭으로 돌아간다.
 * 시작 설정 상태를 받기 전에는 tabs가 undefined다. 받지 못하면 탭 없이 시작 설정만 보여 준다.
 */
export function useSetupTabs(): {
  readonly tabs: Tabs | undefined;
  readonly select: (tab: SetupTab) => void;
} {
  const [tabs, setTabs] = useState<Tabs>();

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    const reset = (): void => {
      void api.getSetupState().match(
        (state) => {
          if (!cancelled) setTabs({ visible: hasTabs(state), tab: initialTab(state) });
        },
        (e) => {
          console.error('시작 설정 상태 조회 실패', e);
          if (!cancelled) setTabs((current) => current ?? WITHOUT_TABS);
        },
      );
    };

    void api
      .onOnboardingShown(reset)
      .map((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .mapErr((e) => console.error('시작 설정 창 표시 구독 실패', e));
    reset();

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const select = (tab: SetupTab): void =>
    setTabs((current) => (current === undefined ? current : { ...current, tab }));

  return { tabs, select };
}
