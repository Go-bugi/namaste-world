# Plan

spec-hash: 08d893d6132bf3ae

## 설계

아이콘, 팝업 배치, 시작 설정 다시 열기, 경험치 규칙은 이미 구현되어 있습니다. 이번 변경에서는 스펙에 맞는 테스트로 그 구현을 확인하고, 아직 없는 종료 메뉴, Windows의 종료 동작, 저장한 설정으로 바로 작은 창을 여는 동작을 만듭니다.

### 층 배치

| 층 | 파일 | 하는 일 |
| --- | --- | --- |
| core(Rust) | `placement.rs` | 이미 있는 `anchor_display`, `below_rect`, `top_corner_rect`는 그대로 두고 스펙 테스트를 더함. 창을 닫을 때 앱을 끝낼지 정하는 `quits_when_closed`를 더함 |
| core(Rust) | `level/domain/level.rs` | `apply_unless_onboarding`의 첫 인자 이름과 설명을 "시작 설정을 아직 마치지 않음"에 맞춤. 계산은 그대로 |
| core(Rust) | `placement.rs` | 앱을 켤 때 열 창을 정하는 `startup_window`를 더함 |
| core(Rust) | `shell/choice.rs` | 앱을 켤 때 감지할지와 그때 쓸 셸을 정하는 `startup_shell`을 더함 |
| 로직(Rust) | `login/check.rs` | 감지 결과에서 실행 파일을 찾아 로그인까지 확인하는 `installed_login`을 더함. CLI 실행은 이미 있는 `LoginHost` trait으로 받음 |
| core(TS) | `features/onboarding/domain/stepper.ts` | 단계 표시줄에서 칠할 단계를 정하는 `reachedSteps`를 더함 |
| shell(Rust) | `tray.rs` | 아이콘에 "종료" 메뉴를 붙이고, 고르면 앱을 끝냄. 왼쪽 클릭은 이벤트 처리 밖에서 `window::onboarding::toggle`을 부름 |
| shell(Rust) | `tasks/startup.rs`(새 파일) | 저장한 선택을 읽고, 감지와 로그인 확인을 거쳐 작은 창이나 시작 설정 창을 엶 |
| shell(Rust) | `tasks/agent_detection.rs` | `spawn_startup_detection`을 없앰(`startup.rs`가 감지를 시작함). 마지막 감지와 셸이 다를 때만 감지하는 `run_if_shell_changed`를 더함 |
| shell(Rust) | `commands/login.rs`, `commands/shell.rs` | 각각 `installed_login`, `run_if_shell_changed`를 부르게 바꿈. 동작은 그대로 |
| shell(Rust) | `window/onboarding.rs`, `window/main.rs` | 최소화된 창도 다시 보이게 함. 아이콘으로 여닫는 동작은 창 전환과 같은 잠금(`WindowSwitch`)을 씀 |
| shell(Rust) | `lib.rs` | `setup`에서 `startup.rs`를 띄움 |
| platform | `platform/macos.rs` | 독 아이콘을 누르면 다른 창이 떠 있어도 `window::show_current`를 부름 |
| platform | `platform/mod.rs` | macOS가 아닌 OS의 `on_window_event`에서 작은 창을 닫으면 앱을 끝냄 |
| shell(React) | `features/onboarding/StepIndicator.tsx` | 컴포넌트 안의 계산을 `reachedSteps`로 바꿈 |
| 문서 | `AGENTS.md` | `tray.rs` 설명에 종료 메뉴를 더함 |

`tasks/level_tracker.rs`와 `features/setup-tabs/`는 바꾸지 않습니다. 둘 다 `SelectionState`에 값이 있는지로 판단하므로, 바로 작은 창을 연 뒤 그 값을 채우면 경험치를 세고 상태 탭을 먼저 보여 줍니다. `commands/onboarding.rs`는 `finished_this_run`의 설명만 맞추고, `tauri.conf.json`은 그대로 둡니다.

### 앱을 켤 때의 순서

1. 시작 설정 창은 지금처럼 숨긴 채 만들어집니다. `startup.rs`가 저장한 선택과 셸을 읽습니다.
2. 저장한 선택이 없거나 읽을 수 없으면 시작 설정 창을 바로 보입니다. macOS에서는 감지도 함께 시작합니다.
3. 저장한 선택이 있으면 `startup_shell`의 셸로 감지하고, 끝나면 `installed_login`으로 로그인을 확인합니다. 훅 설치는 이미 있는 시작 설치 작업이 감지 결과를 받아 따로 진행하므로 기다리지 않습니다.
4. `startup_window`가 "main"이면 `WindowSwitch`를 잡고 작은 창을 엽니다. 열린 뒤 저장한 값을 `SelectionState`에 넣고, 숨어 있는 시작 설정 창은 없앱니다. "onboarding"이거나 작은 창을 열지 못하면 시작 설정 창을 보입니다.

확인하는 동안 사용자가 아이콘으로 시작 설정 창을 열었으면 그 창은 없애지 않습니다. 그사이 시작 설정을 마쳐 `SelectionState`에 값이 있으면, 새로 고른 값을 저장한 값으로 덮지 않도록 4번을 건너뜁니다.

### 타입과 경계

새 Rust 명령, 이벤트, 주고받는 타입, capability 권한은 없습니다. 메뉴는 Rust에서만 다루고, 필요한 `tray-icon` feature는 이미 켜져 있습니다.

### 시그니처

새로 만드는 함수입니다.

```rust
// placement.rs
/// 사용자가 `label` 창을 닫았을 때 앱을 끝내야 하는가. 창을 닫으면 숨기기만 하는 macOS에서는 쓰지 않는다.
/// 작은 창("main")이면 다른 창이 남아 있어도 true, 시작 설정 창("onboarding")과 영상 창("recap")이면 false.
pub fn quits_when_closed(label: &str) -> bool;
```

```ts
// features/onboarding/domain/stepper.ts
/** 단계 표시줄에서 칠할 단계. steps의 첫 단계부터 current까지이고, 단계의 일이 끝났는지는 보지 않는다. current가 steps에 없으면 빈 배열. */
export function reachedSteps(steps: readonly StepId[], current: StepId): readonly StepId[];
```

```rust
// placement.rs
/// 앱을 켤 때 열 창. `login`은 저장한 에이전트의 로그인 확인 결과이고, 저장한 선택이 없거나 읽을 수 없으면 None이다.
/// 로그인됨(방식은 상관없음)이면 "main", 로그인 안 됨, 확인 실패, None이면 "onboarding".
pub fn startup_window(login: Option<&LoginStatus>) -> &'static str;

// shell/choice.rs
/// 앱을 켤 때 바로 감지한다면 그때 쓸 셸. 감지하지 않으면 None.
/// `always`(macOS)면 저장한 선택과 상관없이 감지한다. 아니면(Windows) `has_selection`일 때만 감지한다.
/// 셸은 `effective_shell(saved, git_bash_available)`과 같다. macOS는 셸을 고르지 않아 이 값을 쓰지 않는다.
pub fn startup_shell(always: bool, has_selection: bool, saved: Option<ShellKind>, git_bash_available: bool) -> Option<ShellKind>;

// login/check.rs
/// 감지 결과에서 `agent`와 `environment`가 같고 설치됨인 항목을 찾아 그 실행 파일로 로그인 상태를 확인한다.
/// 그런 항목이 없으면(설치되지 않음, 확인 실패, 멈춤, 다른 환경에만 있음) CLI를 실행하지 않고 `Failed { reason: NotInstalled }`를 준다.
/// 그 밖의 결과와 시간 제한은 `check_login`과 같다.
pub async fn installed_login(host: &impl LoginHost, detection: &Detection, agent: AgentKind, environment: &Environment, limit: Duration) -> LoginStatus;
```

이미 있는 함수입니다. 동작은 바꾸지 않고 이번 스펙의 시나리오로 테스트를 더합니다.

```rust
// placement.rs
/// 아이콘이 있는 모니터 번호와, 배치 계산 좌표계로 바꾼 아이콘 사각형.
/// `icon`은 물리 픽셀이다. `divisors[i]`는 논리 좌표계(macOS)면 그 모니터 배율, 물리 좌표계(Windows)면 1이다.
/// 어느 모니터에도 들지 않거나 너비나 높이가 0이면(아직 놓이지 않은 아이콘) None.
pub fn anchor_display(displays: &[Display], divisors: &[f64], icon: Rect) -> Option<(usize, Rect)>;

/// 아이콘 아래에 `gap`만큼 띄우고 가로 가운데를 맞춘 `size`(논리 크기) 창의 사각형. 아래에 자리가 없으면 아이콘 위에 둔다.
/// 작업 영역을 벗어나지 않게 옮기고, 작업 영역보다 크면 줄인다. 앱은 `size`에 (360, 600), `gap`에 4를 넘긴다.
pub fn below_rect(display: &Display, icon: Rect, size: (f64, f64), gap: f64) -> Rect;

/// 작업 영역의 오른쪽 위에 `margin`(논리 여백)만큼 띄운 창의 사각형. 아이콘 위치를 모를 때 쓰고, 앱은 `margin`에 8을 넘긴다.
pub fn top_corner_rect(display: &Display, size: (f64, f64), margin: f64) -> Rect;

/// 창 사각형의 중심이 들어 있는 모니터의 번호. 없으면 primary(주 모니터 번호). primary도 None이면 0. displays가 비면 None.
/// 시작 설정 창 없이 작은 창을 열 때 앱은 어느 모니터에도 들지 않는 사각형을 넘긴다.
pub fn pick_display(displays: &[Display], window: Rect, primary: Option<usize>) -> Option<usize>;

// level/domain/level.rs
/// 이벤트를 반영한 누적 경험치와, 레벨이 바뀌었으면 새 레벨. `setup_pending`(이번 실행에서 시작 설정을 아직 마치지 않음)이면 그대로 둔다.
pub fn apply_unless_onboarding(setup_pending: bool, xp_units: u64, event: &HookEvent) -> (u64, Option<LevelStatus>);
```

`Display`는 `bounds`, `work_area`(둘 다 `Rect`), `scale`을 가집니다. `Rect`는 `x`, `y`(i32), `width`, `height`(u32)입니다. 경험치 단위는 1/20점이라 질문 하나는 10입니다.

창과 아이콘을 직접 다루는 부분(`tray.rs`, `tasks/`, `window/`, `platform/`)은 자동 테스트를 쓰지 않고 작업마다 적은 방법으로 확인합니다.

### 결정

- **종료 메뉴는 `TrayIconBuilder::menu`로 붙입니다.** `show_menu_on_left_click(false)`가 이미 있어 왼쪽 클릭은 창을 여닫고 메뉴는 오른쪽 클릭에만 나옵니다. 메뉴를 직접 띄우는 코드를 쓰지 않아도 됩니다.
- **종료는 `AppHandle::exit(0)`으로 합니다.** `RunEvent::Exit`를 거치므로 훅 서버의 연결 파일을 지우는 정리도 그대로 돕니다. macOS에서 창 닫기를 숨기기로 바꾸는 처리와도 상관없습니다.
- **메뉴 이벤트는 항목 id로 가려 받습니다.** `on_menu_event`에는 앱의 다른 메뉴 이벤트도 들어옵니다.
- **Windows의 종료는 `CloseRequested`에서 합니다.** 창이 없어질 때(`Destroyed`)로 하면, 작은 창을 여는 데 실패해 만든 창을 없앨 때도 앱이 꺼집니다.
- **메뉴를 만들지 못하면 메뉴 없이 아이콘을 만듭니다.** 아이콘까지 없으면 시작 설정을 다시 열 수 없습니다.
- **영상 창이 떠 있어도 Windows에서 작은 창을 닫으면 앱을 끝냅니다.** FR-WINDOW-007은 다른 창이 있을 때를 예외로 두지 않습니다.
- **시작 설정 창은 계속 숨긴 채 만들어 둡니다.** 필요할 때 만들면, 확인하는 동안 독 아이콘을 눌러도 보일 창이 없습니다(FR-WINDOW-006).
- **설치 여부는 로그인 확인 결과 하나로 함께 판단합니다.** 설치되지 않았으면 `installed_login`이 확인 실패를 주므로, 창을 정하는 규칙이 "로그인됨이면 작은 창" 하나로 끝납니다.
- **Windows의 셸 비교와 감지는 같은 잠금 안에서 합니다.** 앱을 켤 때의 감지가 끝나기 전에 셸 선택 단계에서 다음을 누를 수 있습니다. 따로 하면 같은 셸로 두 번 감지하거나, 바꾼 셸의 환경에 훅을 설치하지 않게 됩니다.
- **Windows에서 아이콘을 누르면 창을 다른 작업에서 만듭니다.** Tauri 문서는 Windows의 이벤트 처리 중에 창을 만들면 멈출 수 있다고 안내합니다.

### 위험

- [CLI나 셸이 응답하지 않으면 창이 최대 15초 뒤에 뜸] → 이미 있는 시간 상한(SC-AGENT-001의 10초, SC-AGENT-002의 5초)으로 끊고 시작 설정 창을 엽니다. 그동안에도 메뉴 막대 아이콘으로 시작 설정 창을 열 수 있습니다.
- [`add-status-dashboard`의 FR-STATUS-001, FR-STATUS-002는 "이번 실행에서 시작 설정을 마쳤으면" 상태 탭을 보인다고 적어, 바로 작은 창을 연 실행을 다루지 않음] → 코드는 이미 맞으므로 그 변경의 스펙 문구만 고칩니다. 이 변경을 끝낸 뒤 그 변경에서 clarify부터 다시 진행하고, 두 변경을 같은 브랜치에서 archive합니다.

- [이 Mac에서는 Windows의 종료와 알림 영역 메뉴를 실행해 볼 수 없음] → 어느 창에서 끝낼지는 `quits_when_closed` 테스트로, 컴파일은 PR CI(Linux도 같은 코드를 씀)로 확인합니다. 실제 동작은 작업 5.2로 Windows 컴퓨터에서 확인합니다.
- [이미 있는 구현이 새 테스트에서 실패함] → 테스트를 고치지 않고 구현을 스펙에 맞춥니다. 스펙이 틀렸다고 보이면 멈추고 묻습니다.
- [`add-status-dashboard`가 먼저 archive되면 기준 스펙 FR-LEVEL-007과 어긋남] → 이 변경을 먼저 archive합니다.
- [메뉴 막대 클릭은 자동으로 확인할 수 없음] → 작업 5.1에서 사람이 직접 눌러 확인합니다.

## 작업

### 1. 계산(core)

- [x] 1.1 `test-writer`가 `quits_when_closed`와 `reachedSteps`의 테스트를 먼저 씁니다. 확인: 새 테스트가 실패 (FR-WINDOW-007, FR-START-002)
- [x] 1.2 `test-writer`가 이미 있는 배치 계산과 경험치 규칙의 스펙 테스트를 더합니다. 아이콘 아래 가운데, 화면 오른쪽 끝, 아래쪽 작업 표시줄, 배율이 다른 보조 모니터, 아이콘 위치를 모를 때의 여백, 작업 영역을 벗어나지 않음, 시작 설정을 마친 뒤의 경험치. 확인: `pnpm test:rust` 통과. 실패하면 구현을 고침 (FR-START-001, FR-START-016, FR-LEVEL-007)
- [x] 1.3 두 함수를 구현하고 `apply_unless_onboarding`의 인자 이름과 설명을 맞춥니다. 확인: 1.1 테스트 통과, `pnpm lint:rust`와 `pnpm typecheck` 통과 (FR-WINDOW-007, FR-START-002, FR-LEVEL-007)

### 2. 단계 표시줄

- [x] 2.1 `StepIndicator.tsx`가 `reachedSteps`를 쓰게 합니다. 확인: 감지 단계에서 훅 설치가 끝나도 첫 칸만 칠해지고, 화면 읽기용 글자에는 훅 설치가 완료로 나옴 (FR-START-002)

### 3. 종료

- [x] 3.1 macOS가 아닌 OS의 `on_window_event`에서 `quits_when_closed`가 true인 창의 닫기 요청이 오면 앱을 끝냅니다. 확인: `pnpm lint:rust` 통과, 이 코드의 컴파일은 PR CI의 Linux 검사에서 확인 (FR-WINDOW-007)
- [x] 3.2 `tray.rs`에 "종료" 메뉴를 붙이고 `AGENTS.md`의 `tray.rs` 설명을 맞춥니다. 확인: `pnpm dev`에서 오른쪽 클릭에 메뉴가 나오고, 고르면 앱이 끝나며 `~/.namaste-world/endpoint`가 지워짐 (FR-TRAY-003)

### 4. 바로 작은 창 열기

- [x] 4.1 `test-writer`가 `startup_window`, `startup_shell`, `installed_login`의 테스트를 먼저 쓰고, 어느 모니터에도 들지 않는 사각형이면 주 모니터를 고르는 `pick_display`의 스펙 테스트를 더합니다. 삭제됨, 로그아웃됨, 시간 초과, 멈춘 WSL, 다른 환경에만 설치됨을 포함합니다. 확인: 새 함수의 테스트가 실패하고 `pick_display` 테스트는 통과 (FR-START-001, FR-START-013, FR-AGENT-007, FR-WINDOW-003)
- [x] 4.2 세 함수를 구현하고 `commands/login.rs`가 `installed_login`을 쓰게 합니다. 확인: 4.1 테스트와 이미 있는 로그인 테스트 통과 (FR-START-001, FR-AGENT-007)
- [x] 4.3 `run_if_shell_changed`를 만들고 `commands/shell.rs`가 쓰게 합니다. 확인: `pnpm lint:rust`와 `pnpm test:rust` 통과. 실제 동작은 5.2에서 확인 (FR-START-013, FR-AGENT-007)
- [x] 4.4 독 아이콘을 누르면 다른 창이 떠 있어도 작은 창을 앞으로 가져옵니다. 확인: `pnpm lint:rust` 통과. 실제 동작은 5.1에서 확인 (FR-WINDOW-006)
- [x] 4.5 `tasks/startup.rs`를 만들어 `lib.rs`에서 띄우고 `finished_this_run`의 설명을 맞춥니다. 확인: 격리된 데이터 폴더로 앱을 실행해, 저장한 값이 있고 로그인되어 있으면 작은 창만 열리고 훅 이벤트로 경험치가 오름. 값이 없을 때, 깨졌을 때, 저장한 에이전트가 없을 때는 시작 설정 창만 열림 (FR-START-001, FR-START-006, FR-LEVEL-007, FR-WINDOW-003)

### 5. 확인

- [x] 5.1 macOS에서 사람이 직접 확인합니다. 아이콘이 보임, 왼쪽 클릭으로 열고 숨김, 숨겼다 열면 진행하던 단계가 그대로임, 터미널을 눌러도 숨지 않음, 작은 창으로 넘어간 뒤 다시 열면 고른 값이 골라져 있음, 다시 마치면 작은 창이 하나만 남고 숨어 있었으면 다시 보임, 설정을 마치기 전에 숨긴 창을 독 아이콘으로 열면 아이콘 아래에 보임, 앱을 완전히 껐다 켜면 작은 창만 열림, 그 뒤 아이콘을 누르면 상태 탭이 먼저 보이고 설정 탭의 선택 단계에 저장한 값이 골라져 있음, 시작 설정 창이 떠 있거나 숨어 있어도 독 아이콘을 누르면 작은 창이 앞으로 나옴, 오른쪽 클릭 메뉴로 종료됨. 확인: 모두 스펙과 같음 (FR-TRAY-001, FR-TRAY-002, FR-TRAY-003, FR-START-001, FR-START-006, FR-START-016, FR-START-015, FR-WINDOW-001, FR-WINDOW-006)
- [x] 5.2 (미확인. Windows에서 확인하지 않고 넘어가기로 사람이 2026-12-23에 정함) Windows 컴퓨터에서 확인합니다. 알림 영역 아이콘 위에 창이 열림, 작은 창으로 넘어간 뒤에도 아이콘으로 다시 열림, 최소화한 창도 아이콘으로 다시 보임, 오른쪽 클릭 메뉴로 종료됨, 시작 설정 창을 열어 두거나 숨긴 채 작은 창에서 Alt+F4를 누르면 앱이 끝남, 저장한 설정으로 켜면 다음을 누르지 않아도 감지와 훅 설치가 되고 작은 창이 열림, 셸 선택 단계에서 같은 셸로 다음을 누르면 다시 감지하지 않음. 확인: 모두 스펙과 같음 (FR-AGENT-007, FR-START-001, FR-START-013, FR-TRAY-001, FR-TRAY-002, FR-TRAY-003, FR-START-016, FR-WINDOW-007)
- [x] 5.3 PR CI와 같은 명령을 모두 돌립니다. 확인: `pnpm format:check:rust`, `pnpm lint:rust`, `pnpm test:rust`, `pnpm format:check`, `pnpm lint`, `pnpm test`, `pnpm build` 통과 (FR-START-001, FR-START-002, FR-START-016, FR-AGENT-007, FR-LEVEL-007, FR-WINDOW-007)
