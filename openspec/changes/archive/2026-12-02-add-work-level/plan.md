# Plan

spec-hash: ac60a768d51ec309

## 설계

### 층 배치

| 층 | 위치 | 하는 일 |
| --- | --- | --- |
| core(Rust) | `src-tauri/src/level/domain/score.rs` | 훅 이벤트 하나의 경험치(FR-LEVEL-001, 006) |
| core(Rust) | `src-tauri/src/level/domain/level.rs` | 누적 경험치에서 레벨, 이벤트 반영(FR-LEVEL-003) |
| core(Rust) | `src-tauri/src/level/domain/progress.rs` | 진행 상황 파일 내용 해석과 직렬화(FR-LEVEL-004) |
| IO(Rust) | `src-tauri/src/level/store.rs` | 진행 상황 파일 읽기, 쓰기, 깨진 파일 백업. 파일 접근은 `level::store::ProgressFs` trait으로 받음(FR-LEVEL-004) |
| IO 구현(Rust) | `src-tauri/src/platform/fs.rs` | `NativeFs`에 `ProgressFs` 구현. 쓰기는 기존 `write_file`(임시 파일 뒤 바꿔치기) |
| 공유 상태(Rust) | `src-tauri/src/state.rs` | `LevelState`: 불러온 뒤의 진행 상황. 불러오기 전에는 비어 있고 명령이 기다림 |
| 백그라운드 작업(Rust) | `src-tauri/src/tasks/level_tracker.rs` | 시작할 때 진행 상황을 불러오고, 훅 이벤트를 받아 시작 설정 창이 없을 때만 경험치를 더하고 저장하고, 레벨이 바뀌면 `level-changed`를 보냄 |
| shell(Rust) | `src-tauri/src/tasks/hook_server.rs` | 받은 이벤트를 renderer로 보내는 것과 함께 `level_tracker`의 채널로도 넘김 |
| 명령(Rust) | `src-tauri/src/commands/level.rs` | `level_status` 명령. `lib.rs`의 `generate_handler!`에 등록 |
| 훅 요약(Rust) | `src-tauri/src/hook/domain/request.rs`, `model.rs` | 본문의 `agent_id`를 요약 필드로 읽어 `HookEvent.agent_id`에 담음(FR-LEVEL-006) |
| 이벤트 이름 | `src-tauri/src/events.rs`, `src/renderer/src/types/ipc.ts` | `LEVEL_CHANGED = "level-changed"` |
| IO(TS) | `src/renderer/src/api/index.ts` | `getLevelStatus`, `onLevelChanged` |
| React | `src/renderer/src/features/level/useLevel.ts`, `LevelBadge.tsx` | 처음에 레벨을 묻고 바뀔 때마다 갱신, 창 구석에 `Lv<N>` 표시(FR-LEVEL-005) |
| 창 조립 | `src/renderer/src/windows/main/App.tsx` | `LevelBadge`를 작은 창에 붙임 |
| 문서 | `design/prd.md` | D-01, D-02를 이 변경의 점수와 기준값으로 고침 |

레벨을 쓰는 곳이 작은 창 하나뿐이라 `stores/`에 store를 만들지 않고 `useLevel`의 지역 상태로 둡니다. renderer에는 계산이 없어 TS core 파일은 없습니다.

### 타입과 경계

- `HookEvent`에 `agent_id: Option<String>`을 더합니다(`#[ts(optional)]`, `skip_serializing_if`). Claude Code는 서브에이전트의 도구 이벤트에 `agent_id`를 담아 보내고, Codex의 `PostToolUse`에는 이 필드가 없습니다. `pnpm test:rust`로 `types/bindings/HookEvent.ts`를 다시 만듭니다.
- 새 타입 `LevelStatus { level: u8 }`(`level::domain::level`, `#[derive(Serialize, TS)]`, `#[ts(export)]`). 명령 반환값이자 `level-changed` 이벤트 payload입니다. 누적 경험치는 화면에 보이지 않으므로 넘기지 않습니다.
- 새 명령 `level_status() -> LevelStatus`. 실패하는 경우가 없어 에러 타입이 없습니다.
- 새 이벤트 `level-changed`(payload `LevelStatus`). 레벨이 바뀔 때만 보냅니다.
- 앱 명령과 이벤트 수신만 쓰므로 capability 권한은 바꾸지 않습니다(`core:default`에 이벤트 수신이 들어 있음).
- 진행 상황 파일: 앱 데이터 폴더(`app.path().app_data_dir()`, 시작 설정 선택 파일과 같은 곳)의 `level.json`. 내용은 `{"version":1,"xpUnits":<정수>}`입니다. 이벤트 내용은 담지 않습니다.

### 시그니처

경험치는 소수 오차가 쌓이지 않도록 0.05점을 1단위로 하는 정수(`u64`)로 다룹니다. 질문 0.5점은 10단위, 도구 0.05점은 1단위, 파일 수정 0.2점은 4단위, 기준값 80/500/2,000/7,700점은 1,600/10,000/40,000/154,000단위입니다.

```rust
// level/domain/score.rs
/// 경험치 1단위 = 0.05점.
pub const QUESTION_UNITS: u64 = 10;
pub const TOOL_UNITS: u64 = 1;
pub const EDIT_UNITS: u64 = 4;
/// 파일을 고치는 도구 이름. Claude Code의 Edit, Write, MultiEdit, NotebookEdit와 Codex의 apply_patch.
pub const EDIT_TOOLS: [&str; 5] = ["Edit", "Write", "MultiEdit", "NotebookEdit", "apply_patch"];

/// 훅 이벤트 하나의 경험치(단위).
/// - `UserPromptSubmit`: 10. 프롬프트 내용은 보지 않는다(슬래시 명령도 10).
/// - `PostToolUse`: `agent_id`가 있으면(서브에이전트나 에이전트 팀의 팀원) 0, `is_error == Some(true)`면 0,
///   `tool_name`이 `EDIT_TOOLS`에 있으면 4, 그 밖(이름 없음 포함)은 1.
/// - 그 밖의 이벤트(`PostToolUseFailure`, `PermissionRequest`, `Stop`, `UserPromptExpansion` 등): 0.
pub fn units_for(event: &HookEvent) -> u64;
```

```rust
// level/domain/level.rs
/// Lv2~Lv5가 되는 누적 경험치(단위). 80, 500, 2,000, 7,700점.
pub const THRESHOLDS: [u64; 4] = [1_600, 10_000, 40_000, 154_000];

/// 누적 경험치(단위)의 레벨. 1~5. 154,000 이상은 모두 5.
pub fn level_of(xp_units: u64) -> u8;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct LevelStatus { pub level: u8 }

/// 이벤트 하나를 반영한 누적 경험치와, 레벨이 바뀌었으면 새 레벨.
/// 경험치가 0인 이벤트는 `(xp_units, None)`. 더하기는 넘치지 않게 `saturating_add`.
pub fn apply(xp_units: u64, event: &HookEvent) -> (u64, Option<LevelStatus>);

/// 시작 설정 창이 열려 있으면(`onboarding_open`) 이벤트를 반영하지 않고 `(xp_units, None)`,
/// 아니면 `apply`와 같다(FR-LEVEL-007).
pub fn apply_unless_onboarding(
    onboarding_open: bool,
    xp_units: u64,
    event: &HookEvent,
) -> (u64, Option<LevelStatus>);
```

```rust
// level/domain/progress.rs
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Progress { pub xp_units: u64 }

/// 진행 상황 파일 내용. JSON 객체가 아니거나 `version`이 1이 아니거나
/// `xpUnits`가 0 이상의 정수가 아니면 `None`.
pub fn parse_progress(text: &str) -> Option<Progress>;

/// 파일에 쓸 내용. `parse_progress(&progress_json(p)) == Some(p)`.
pub fn progress_json(progress: &Progress) -> String;
```

```rust
// level/store.rs
/// 진행 상황 파일에 접근하는 방법. `platform::fs::NativeFs`가 구현하고, 테스트는 메모리 구현을 쓴다.
pub trait ProgressFs {
    /// 파일 내용. 없으면 `Ok(None)`.
    async fn read(&self, path: &Path) -> io::Result<Option<String>>;
    /// 임시 파일에 쓴 뒤 바꿔치기한다.
    async fn write(&self, path: &Path, contents: &str) -> io::Result<()>;
    async fn rename(&self, from: &Path, to: &Path) -> io::Result<()>;
}

/// 진행 상황을 불러온다.
/// - 파일이 없으면 0.
/// - 읽기는 됐는데 `parse_progress`가 `None`이면 `<파일 이름>.bak`으로 옮기고(이미 있으면 덮어씀) 0.
/// - 읽기 자체가 실패하면(권한 등) 파일을 건드리지 않고 0.
pub async fn load(fs: &impl ProgressFs, path: &Path) -> Progress;

/// 진행 상황을 쓴다. 실패는 그대로 돌려주고, 부르는 쪽(작업)은 기록만 하고 계속한다.
pub async fn save(fs: &impl ProgressFs, path: &Path, progress: &Progress) -> io::Result<()>;
```

```rust
// commands/level.rs
/// 지금 레벨. 앱 시작 때 진행 상황을 불러오기 전이면 끝날 때까지 기다린다.
#[tauri::command]
pub async fn level_status(state: tauri::State<'_, LevelState>) -> Result<LevelStatus, ()>;
```

```ts
// api/index.ts
/** 지금 레벨. 진행 상황을 불러오는 중이면 끝날 때까지 기다린다. */
getLevelStatus: () => ResultAsync<LevelStatus, IpcError>;
/** 레벨이 바뀔 때마다 handler를 부른다. */
onLevelChanged: (handler: (status: LevelStatus) => void) => ResultAsync<UnlistenFn, IpcError>;
```

### 결정

- **계산과 저장은 Rust에서 합니다.** 작은 창이 닫혀 있거나 renderer가 다시 불러와도 이벤트를 놓치지 않고, 파일 저장도 한 곳에서만 합니다. renderer는 레벨만 받습니다.
- **경험치는 0.05점 단위의 정수로 셉니다.** 소수를 더하면 오차가 쌓여 499.95 같은 경계(FR-LEVEL-003)가 틀어집니다.
- **서브에이전트와 팀원은 `agent_id`로만 가립니다.** Claude Code는 둘 다에 `agent_id`를 붙이고, 둘 다 0점입니다(Q7, Q11). `agent_type`은 `--agent`로 시작한 메인 세션에도 붙어서 쓰지 않습니다. 필드가 없으면 메인으로 봅니다(Q10).
- **실패는 기존 `HookEvent.is_error`를 씁니다.** 실패 이벤트와 도구 응답의 `is_error`, `success` 표시를 이미 담고 있습니다(Q9). 출력 글자는 보지 않습니다.
- **이벤트마다 저장하되 몰리면 합칩니다.** `level_tracker`가 채널에 쌓인 이벤트를 모두 반영한 뒤 한 번 씁니다. 하루 이벤트가 수천 개여도 파일이 작아 부담이 적고, 앱이 갑자기 꺼져도 잃는 양이 거의 없습니다. 일정 시간마다 쓰는 방식은 꺼질 때 잃는 양이 커서 쓰지 않습니다.
- **이벤트 전달은 `hook_server`가 채널로 넘깁니다.** `level_tracker`가 renderer의 이벤트를 다시 듣는 방식은 창이 없을 때 끊겨서 쓰지 않습니다.

- **시작 설정 중인지는 `level_tracker`가 창으로 판단합니다.** 이벤트를 반영할 때마다 `window::ONBOARDING` 창이 있는지 보고 그 값을 `apply_unless_onboarding`에 넘깁니다. 시작 설정을 마치면 작은 창을 연 뒤 시작 설정 창을 없애므로, 그 짧은 사이의 이벤트는 세지 않습니다. 창 상태를 따로 저장하는 플래그는 창과 어긋날 수 있어 쓰지 않습니다.

### 위험

- [Claude Code의 managed 설정 훅이 실패한 호출에도 `PostToolUse`를 보내고 `tool_response`가 문자열임] → `is_error`가 없어 1단위가 들어갑니다. 드문 경우라 그대로 둡니다.
- [Codex Bash가 0이 아닌 종료 코드로 끝나도 `PostToolUse`가 오고 실패 표시가 없음] → 1단위가 들어갑니다(Q8에서 출력을 보지 않기로 함).
- [앱 시작 직후 진행 상황을 불러오기 전에 이벤트가 옴] → 채널에 쌓아 두었다가 불러온 뒤 반영합니다. 명령은 불러오기가 끝날 때까지 기다립니다.
- [진행 상황 파일이 있는데 읽기가 실패함(잠금, 권한)] → 이 변경에서 다루지 않습니다(clarify Q12 보류). 나중에 권한 알림을 띄우는 작업에서 정합니다. 그때까지는 0부터 세고 다음 저장이 기존 파일을 덮어쓸 수 있습니다.
- [진행 상황 파일 쓰기 실패(권한, 디스크)] → 메모리의 값으로 계속 세고 다음 이벤트 때 다시 씁니다. `eprintln!`으로만 남기고 이벤트 내용은 쓰지 않습니다.
- [`HookEvent`에 필드를 더해 기존 테스트의 구조체 리터럴이 깨짐] → 같은 작업에서 `agent_id: None`을 채웁니다.

## 작업

### 1. 경험치 계산(core)

- [x] 1.1 `test-writer`가 `level/domain/score.rs`, `level.rs`의 테스트를 먼저 씁니다. 질문, 도구 성공, 파일 수정, 같은 파일 반복 수정, 실패 이벤트, 도구 응답의 실패 표시, `agent_id`가 있는 이벤트(서브에이전트, 팀원), `agent_id`가 없는 이벤트, 에러 코드로 끝났지만 실패 표시 없는 Bash, 슬래시 명령, 점수 없는 이벤트, 기준값 경계(499.95점/500점), Lv5 뒤 계속 쌓임, SC-LEVEL-001의 44일·45일 시뮬레이션. 확인: `pnpm test:rust`가 컴파일 실패나 테스트 실패로 끝남 (FR-LEVEL-001, FR-LEVEL-003, FR-LEVEL-006, SC-LEVEL-001)
- [x] 1.2 `HookEvent`와 요약 필드에 `agent_id`를 더하고 기존 구조체 리터럴을 고칩니다. 1MB를 넘는 본문의 요약 해석에서도 읽히는지 `request.rs` 테스트로 확인합니다. 확인: `pnpm test:rust` 통과, `types/bindings/HookEvent.ts`에 `agentId?: string` (FR-LEVEL-006)
- [x] 1.3 `units_for`, `level_of`, `apply`, `LevelStatus`를 구현합니다. 확인: 1.1 테스트 통과, `types/bindings/LevelStatus.ts` 생성 (FR-LEVEL-001, FR-LEVEL-003, FR-LEVEL-006, SC-LEVEL-001)
- [x] 1.4 `test-writer`가 `apply_unless_onboarding`의 테스트를 먼저 씁니다. 시작 설정 창이 열려 있으면 질문과 도구 사용이 0, 닫혀 있으면 `apply`와 같음. 확인: `pnpm test:rust` 실패 (FR-LEVEL-007)
- [x] 1.5 `apply_unless_onboarding`을 구현합니다. 확인: 1.4 테스트 통과 (FR-LEVEL-007)

### 2. 진행 상황 저장

- [x] 2.1 `test-writer`가 `level/domain/progress.rs`와 `level/store.rs`(메모리 `ProgressFs`)의 테스트를 먼저 씁니다. 파일 없음, 정상 파일, 깨진 JSON의 백업과 0부터 시작, 읽기 실패 때 파일을 건드리지 않음, 왕복 직렬화, 파일 내용에 경험치 말고 다른 값이 없음. 확인: `pnpm test:rust` 실패 (FR-LEVEL-004)
- [x] 2.2 `parse_progress`, `progress_json`, `load`, `save`와 `NativeFs`의 `ProgressFs` 구현을 만듭니다. 확인: 2.1 테스트 통과, `pnpm lint:rust` 통과 (FR-LEVEL-004)

### 3. 앱에 연결(Rust)

- [x] 3.1 `state.rs`에 `LevelState`, `tasks/level_tracker.rs`에 불러오기, 시작 설정 창이 없을 때만 이벤트 반영(`apply_unless_onboarding`), 저장, `level-changed` 보내기를 만들고 `hook_server`가 이벤트를 채널로 넘기게 합니다. `events.rs`에 `LEVEL_CHANGED`를 더합니다. 확인: `pnpm dev`로 앱을 켜고 Claude Code에 질문한 뒤 앱 데이터 폴더의 `level.json`의 `xpUnits`가 10 늘어남. `selection.json`을 지워 시작 설정 창이 뜬 상태에서는 도구를 써도 늘지 않음 (FR-LEVEL-001, FR-LEVEL-004, FR-LEVEL-007)
- [x] 3.2 `commands/level.rs`의 `level_status`를 만들고 `lib.rs`에 등록합니다. 확인: `level.json`에 `xpUnits` 1,590을 넣고 앱을 켠 뒤 질문 하나에 `level-changed`가 `{level: 2}`로 옴(개발자 도구 콘솔), 앱을 다시 켜면 `level_status`가 2 (FR-LEVEL-003, FR-LEVEL-004, FR-LEVEL-005)
- [x] 3.3 서브에이전트를 띄우는 질문을 Claude Code에 보내 서브에이전트의 도구 이벤트에 `agent_id`가 실제로 오는지, 메인 에이전트의 도구 이벤트에는 `agent_id`가 없는지, Codex의 파일 수정이 `apply_patch`로 오는지 확인합니다. 다르면 멈추고 clarify로 돌아갑니다. 확인: 개발자 도구에서 받은 `HookEvent` 확인 (FR-LEVEL-006)

### 4. 작은 창 표시

- [x] 4.1 `types/ipc.ts`에 `LEVEL_CHANGED`, `api/`에 `getLevelStatus`, `onLevelChanged`를 더합니다. 확인: `pnpm typecheck`, `pnpm lint` 통과 (FR-LEVEL-005)
- [x] 4.2 `features/level/useLevel.ts`와 `LevelBadge.tsx`를 만들고 `windows/main/App.tsx`에 붙여, 커서와 상관없이 창 구석에 `Lv<N>`을 항상 보여 줍니다. 경험치 숫자는 보여 주지 않습니다. 확인: `pnpm dev`에서 `xpUnits` 1,590으로 시작해 질문 하나를 보내면 앱을 다시 켜지 않아도 `Lv1`이 `Lv2`로 바뀜 (FR-LEVEL-005)

### 5. 문서와 마무리

- [x] 5.1 `design/prd.md`의 D-01(경험치 규칙)과 D-02(Lv1~Lv5 기준)를 이 변경의 점수, 기준값, 근거로 고칩니다. 확인: `pnpm format:check` 통과 (FR-LEVEL-001, FR-LEVEL-003, FR-LEVEL-006)
- [x] 5.2 PR CI와 같은 명령을 모두 돌립니다. 확인: `pnpm format:check`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm format:check:rust`, `pnpm lint:rust`, `pnpm test:rust` 통과 (SC-LEVEL-001)
