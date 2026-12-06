/**
 * Rust가 renderer로 보내는 이벤트 이름. `src-tauri/src/events.rs`의 상수와 같은 값이다.
 * payload 타입은 `types/bindings/`에 있다.
 */

/** 훅 이벤트를 하나 받았다. payload는 HookEvent다. */
export const HOOK_EVENT = 'hook-event';

/** 훅 설치가 끝났다. payload는 HookInstallation이다. */
export const HOOK_INSTALLATION = 'hook-installation';

/** 영상 창에 새 하루 정리 영상이 왔다. payload는 RecapVideo다. */
export const RECAP_VIDEO = 'recap-video';

/** 영상 창을 닫았다. payload는 없다. */
export const RECAP_CLOSED = 'recap-closed';

/** 레벨이 바뀌었다. payload는 LevelStatus다. */
export const LEVEL_CHANGED = 'level-changed';
