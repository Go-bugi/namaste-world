//! renderer로 보내는 이벤트 이름. `src/renderer/src/types/ipc.ts`에 같은 이름의 상수가 있다.
//! payload 타입은 그 값을 만드는 로직 모듈(`hook::domain::model`)에 정의하고 ts-rs로 내보낸다.

/// 훅 이벤트를 하나 받았다. payload는 `HookEvent`다.
pub const HOOK_EVENT: &str = "hook-event";

/// 훅 설치가 끝났다. payload는 `HookInstallation`이다.
pub const HOOK_INSTALLATION: &str = "hook-installation";

/// 영상 창에 새 하루 정리 영상을 넘겼다. payload는 `RecapVideo`다.
pub const RECAP_VIDEO: &str = "recap-video";

/// 영상 창을 닫았다. 작은 창이 받아 출근 버튼을 보여 준다. payload는 없다.
pub const RECAP_CLOSED: &str = "recap-closed";

/// 누적 경험치가 바뀌었다. payload는 `LevelProgress`다.
pub const LEVEL_PROGRESS: &str = "level-progress";

/// 토큰 사용량이나 읽지 못한 기록 여부가 바뀌었다. payload는 `UsageStatus`다.
pub const USAGE_CHANGED: &str = "usage-changed";

/// 숨어 있던 시작 설정 창이 다시 보인다. payload는 없다.
pub const ONBOARDING_SHOWN: &str = "onboarding-shown";

/// 레벨이 바뀌었다. payload는 `LevelStatus`다.
pub const LEVEL_CHANGED: &str = "level-changed";
