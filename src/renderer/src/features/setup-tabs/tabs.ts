import type { SetupState } from '@renderer/types/bindings/SetupState';

/** 시작 설정 창의 탭. */
export type SetupTab = 'setup' | 'status';

/** 탭 줄에 놓이는 순서. */
export const SETUP_TABS: readonly SetupTab[] = ['setup', 'status'];

/** 탭 줄을 보일지. 저장했거나 이번 실행에서 고른 값이 있으면 true다. */
export function hasTabs(state: SetupState): boolean {
  return state.selection !== undefined;
}

/** 창이 열리거나 다시 보일 때의 탭. 이번 실행에서 시작 설정을 마쳤거나 저장한 설정으로 작은 창을 바로 열었으면 'status', 아니면 'setup'이다. */
export function initialTab(state: SetupState): SetupTab {
  return state.finishedThisRun ? 'status' : 'setup';
}

/** 탭 줄에서 키를 눌렀을 때 고를 탭. 왼쪽과 오른쪽 화살표는 양 끝에서 돌고, Home과 End는 처음과 끝이다. 다른 키는 undefined다. */
export function tabForKey(current: SetupTab, key: string): SetupTab | undefined {
  const count = SETUP_TABS.length;
  const index = SETUP_TABS.indexOf(current);
  switch (key) {
    case 'ArrowRight':
      return SETUP_TABS[(index + 1) % count];
    case 'ArrowLeft':
      return SETUP_TABS[(index - 1 + count) % count];
    case 'Home':
      return SETUP_TABS[0];
    case 'End':
      return SETUP_TABS[count - 1];
    default:
      return undefined;
  }
}
