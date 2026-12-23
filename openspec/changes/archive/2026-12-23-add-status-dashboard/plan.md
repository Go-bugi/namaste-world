# Plan

spec-hash: a604085a2a39b867

## 설계

### 층 배치

| 층 | 파일 | 하는 일 |
| --- | --- | --- |
| core(Rust) | `level/domain/level.rs` | 누적 경험치에서 화면에 줄 값(`LevelProgress`) 계산을 더함 |
| core(Rust) | `usage/domain/transcript.rs`(새) | 대화 기록 한 줄에서 응답의 ID, 시각, 토큰 수 뽑기 |
| core(Rust) | `usage/domain/ledger.rs`(새) | 중복 제거, 이번 실행 뒤의 응답만 합산, 날짜 넘김, 읽지 못한 기록 관리 |
| core(Rust) | `usage/domain/source.rs`(새) | 훅 이벤트에서 읽을 기록 경로 고르기 |
| core(Rust) | `usage/domain/file.rs`, `model.rs`(새) | 저장 형식, 주고받는 타입 |
| 로직(Rust) | `usage/store.rs`, `usage/collect.rs`(새) | 저장 파일 불러오기와 쓰기, 기록의 새 줄 읽기. 파일 접근은 `UsageFs` trait |
| platform | `platform/fs.rs` | `NativeFs`에 `UsageFs` 구현 |
| shell(Rust) | `tasks/usage_tracker.rs`(새), `tasks/level_tracker.rs`, `tasks/hook_server.rs` | 이벤트를 받아 세고, 저장하고, 알림 |
| shell(Rust) | `commands/level.rs`, `commands/usage.rs`(새), `commands/onboarding.rs`, `state.rs`, `events.rs`, `lib.rs`, `window/onboarding.rs` | 명령, 상태, 이벤트, 창이 다시 보일 때 알림 |
| IO(TS) | `api/index.ts`, `types/ipc.ts` | 새 명령과 이벤트 |
| core(TS) | `features/setup-tabs/tabs.ts`, `features/status/statusView.ts`(새) | 탭 표시 규칙, 화면에 보일 글자와 숫자 |
| shell(React) | `features/setup-tabs/SetupTabs.tsx`, `useSetupTabs.ts`(새) | 탭 줄, 탭 전환 |
| shell(React) | `features/status/StatusPanel.tsx`, `useStatus.ts`(새) | 상태 탭 화면과 구독 |
| 3D | `scene/RoomStage.tsx`(새) | `BuddyScene.tsx`에서 카메라, 조명, 방을 옮겨 작은 창과 미리보기가 함께 씀 |
| 3D | `scene/Furniture.tsx`(새) | `BuddyScene.tsx`에서 책상, 의자, 레벨별 배치(`DESKS`)를 옮겨 함께 씀 |
| 3D | `scene/RoomPreview.tsx`(새) | 방에 레벨의 책상과 의자만 놓은 멈춘 장면 |
| shell(React) | `features/status/PreviewSlot.tsx`(새) | 높이 140인 자리. 불러오는 중이거나 오류가 나면 비워 둠 |
| 창 조립 | `windows/onboarding/App.tsx`, `assets/onboarding.css` | 탭 안에 `Onboarding`과 `StatusPanel`을 넣음. `RoomPreview`를 `StatusPanel`에 넘기고 섹션 간격을 줄임 |

Rust 모듈 `usage`는 `tauri`를 import하지 않습니다. TS의 새 기능 폴더는 core 파일이 하나씩이라 `domain/`을 만들지 않습니다.

`features/`와 `scene/`은 서로 import하지 않으므로 미리보기는 `windows/onboarding/App.tsx`에서 이어 줍니다. 미리보기를 위해 새로 만드는 계산, Rust 명령, 이벤트, 주고받는 타입, capability 권한은 없습니다. 책상 자리는 이미 있는 `deskPlacement`와 `seatFor`로 정하고, 모델 파일은 앱 안의 `public/models/`를 읽습니다.

### 타입과 경계

ts-rs로 내보내는 타입입니다.

```rust
/// 상태 탭에 보일 레벨과 경험치. 점수는 소수점 아래를 버린 값이다.
#[serde(rename_all = "camelCase")]
pub struct LevelProgress {
    /// 1~5.
    pub level: u8,
    /// 누적 경험치(점).
    pub xp: u64,
    /// 다음 레벨 기준값(점). Lv5면 없다.
    #[ts(optional)] #[serde(skip_serializing_if = "Option::is_none")]
    pub next_xp: Option<u64>,
    /// 지금 레벨 기준값을 0, 다음 레벨 기준값을 100으로 둔 위치. 소수점 아래를 버린다. Lv5면 100이다.
    pub percent: u8,
}

/// 에이전트 하나의 토큰 사용량.
#[serde(rename_all = "camelCase")]
pub struct AgentUsage {
    pub agent: AgentKind,
    pub today: u64,
    pub total: u64,
    /// 이번 실행에서 읽지 못한 기록이 있다.
    pub has_uncounted: bool,
}

/// 모든 에이전트의 사용량. `AgentKind::ALL` 순서로 항상 하나씩 있다.
pub struct UsageStatus { pub agents: Vec<AgentUsage> }

/// 탭을 정하는 데 쓰는 시작 설정 상태.
#[serde(rename_all = "camelCase")]
pub struct SetupState {
    /// 이번 실행에서 고른 값, 없으면 저장한 값.
    #[ts(optional)] #[serde(skip_serializing_if = "Option::is_none")]
    pub selection: Option<Selection>,
    /// 이번 실행에서 시작 설정을 마쳤다.
    pub finished_this_run: bool,
}
```

| 종류 | 이름 | 내용 |
| --- | --- | --- |
| 명령 | `level_progress() -> LevelProgress` | 진행 상황을 불러오기 전이면 끝날 때까지 기다림 |
| 명령 | `usage_status() -> UsageStatus` | 사용량을 불러오기 전이면 끝날 때까지 기다림 |
| 명령 | `setup_state() -> SetupState` | 저장 파일이 없거나 깨졌으면 `selection`이 없음 |
| 이벤트 | `level-progress`(`LEVEL_PROGRESS`) | 누적 경험치가 바뀔 때마다. payload는 `LevelProgress` |
| 이벤트 | `usage-changed`(`USAGE_CHANGED`) | 사용량, 날짜, 읽지 못한 기록 여부가 바뀔 때. payload는 `UsageStatus` |
| 이벤트 | `onboarding-shown`(`ONBOARDING_SHOWN`) | 숨어 있던 시작 설정 창이 다시 보일 때. payload 없음 |

`level-changed`와 `level_status`는 그대로라 작은 창은 바뀌지 않습니다. 이벤트 구독은 `core:default`에 들어 있어 capability도 바뀌지 않습니다.

저장 파일은 앱 데이터 폴더의 `usage.json`입니다.

```json
{ "version": 1, "day": "2026-12-23", "agents": { "claude": { "today": 0, "total": 0 }, "codex": { "today": 0, "total": 0 } } }
```

### 시그니처

**Rust core** `level/domain/level.rs`(추가)

```rust
/// 누적 경험치(단위, 1단위 = 0.05점)에서 상태 탭에 보일 값을 만든다.
/// 다음 레벨이 되기 전에는 percent가 100이 되지 않는다.
pub fn progress_of(xp_units: u64) -> LevelProgress;
```

**Rust core** `usage/domain/transcript.rs`

```rust
/// 에이전트 응답 하나.
pub struct Response {
    /// 같은 응답이면 같은 값. Claude Code는 `message.id`, Codex는 `<source>:<누적 total_tokens>`다.
    pub id: String,
    /// 기록된 시각(Unix ms).
    pub at_ms: i64,
    pub tokens: u64,
}

/// 응답 사용량이 들어 있을 수 있는 줄인지. JSON을 해석하기 전에 큰 줄을 거르는 데 쓴다.
/// `parse_line`이 Some인 줄에는 항상 true다.
pub fn may_hold_usage(agent: AgentKind, line: &str) -> bool;

/// 기록 한 줄의 응답. `source`는 그 파일의 경로다. 사용량이 없거나 해석하지 못하는 줄은 None이다.
/// - Claude Code: `type`이 `assistant`이고 `message.id`, `message.usage`, `timestamp`가 있는 줄.
///   input_tokens + cache_creation_input_tokens + output_tokens. 없는 항목은 0이다.
/// - Codex: `payload.type`이 `token_count`이고 `payload.info`가 null이 아닌 줄.
///   `last_token_usage`의 (input_tokens - cached_input_tokens) + output_tokens. 음수가 되지 않는다.
///   id에는 `total_token_usage.total_tokens`를 쓴다.
pub fn parse_line(agent: AgentKind, source: &str, line: &str) -> Option<Response>;
```

**Rust core** `usage/domain/source.rs`

```rust
/// 이벤트 하나로 읽을 기록.
pub enum Source {
    /// 읽을 파일 경로(1개 이상).
    Files(Vec<String>),
    /// 경로를 모른다. 값은 세션 ID(없으면 빈 문자열)다.
    Unknown(String),
}

/// 응답 뒤에 오는 이벤트(PostToolUse, PostToolUseFailure, Stop, StopFailure, SubagentStop, SessionEnd)면 읽을 기록.
/// 그 밖의 이벤트는 None이다.
/// payload의 `transcript_path`와 `agent_transcript_path` 가운데 비어 있지 않은 문자열을 모은다.
/// 하나도 없으면 `known`(그 세션에서 앞서 받은 경로)을 쓰고, 그것도 없으면 Unknown이다.
pub fn source_of(event: &HookEvent, known: Option<&str>) -> Option<Source>;
```

**Rust core** `usage/domain/ledger.rs`

```rust
/// 저장하는 합계. `day`는 `today`가 가리키는 현지 날짜(`YYYY-MM-DD`)다.
pub struct Totals { pub day: String, pub claude: AgentTotals, pub codex: AgentTotals }
pub struct AgentTotals { pub today: u64, pub total: u64 }

/// 이번 실행의 집계 상태. 저장하는 것은 `totals`뿐이다.
pub struct Ledger { /* totals, since_ms, 본 응답 ID, 읽지 못한 기록 */ }

impl Ledger {
    /// `since_ms`는 이번 실행을 시작한 시각이다.
    pub fn new(totals: Totals, since_ms: i64) -> Self;

    /// 응답을 더한다. 이미 본 ID는 건너뛴다(에이전트별로, 파일이 달라도 같은 ID면 한 번).
    /// `since_ms`보다 이른 응답은 더하지 않지만 본 것으로 남긴다.
    /// `day_of`는 시각의 현지 날짜다. `today`와 같은 날짜의 응답만 오늘 사용량에 더한다.
    pub fn add(&mut self, agent: AgentKind, responses: Vec<Response>, today: &str, day_of: impl Fn(i64) -> String);

    /// 날짜가 `today`와 다르면 모든 에이전트의 오늘 사용량을 0으로 하고 날짜를 바꾼다.
    pub fn roll_to(&mut self, today: &str);

    /// `key`(파일 경로나 `Unknown`의 세션 ID)의 기록을 읽지 못했다/읽었다.
    pub fn mark_unread(&mut self, agent: AgentKind, key: &str);
    pub fn mark_read(&mut self, agent: AgentKind, key: &str);

    pub fn totals(&self) -> &Totals;
    pub fn status(&self) -> UsageStatus;
}
```

**Rust core** `usage/domain/file.rs`

```rust
/// JSON이 아니거나 version이 1이 아니거나 숫자나 날짜가 빠졌으면 None. `parse_totals(&totals_json(t)) == Some(t)`다.
pub fn parse_totals(text: &str) -> Option<Totals>;
pub fn totals_json(totals: &Totals) -> String;
```

**Rust 로직** `usage/store.rs`, `usage/collect.rs`

```rust
pub trait UsageFs: Sync {
    /// 파일 전체. 없으면 Ok(None)이다.
    fn read(&self, path: &Path) -> impl Future<Output = io::Result<Option<String>>> + Send;
    fn write(&self, path: &Path, contents: &str) -> impl Future<Output = io::Result<()>> + Send;
    fn rename(&self, from: &Path, to: &Path) -> impl Future<Output = io::Result<()>> + Send;
    /// `offset`부터 줄바꿈으로 끝난 줄 가운데 `keep`이 true인 줄과 다음에 읽을 위치.
    /// 줄바꿈이 아직 없는 마지막 줄은 읽지 않은 것으로 둔다. 파일이 `offset`보다 짧으면 처음부터 읽는다.
    /// 파일이 없으면 NotFound 에러다.
    fn read_lines(&self, path: &Path, offset: u64, keep: fn(&str) -> bool)
        -> impl Future<Output = io::Result<(Vec<String>, u64)>> + Send;
}

pub struct Loaded {
    pub totals: Totals,
    /// 파일이 있는데 읽기 자체가 실패했으면 false. 이때는 이번 실행에서 저장하지 않는다.
    pub writable: bool,
}

/// 파일이 없으면 0. 내용이 깨졌으면 `<파일 이름>.bak`으로 옮기고 0. 읽기가 실패하면 파일을 두고 0이다.
pub async fn load(fs: &impl UsageFs, path: &Path, today: &str) -> Loaded;
pub async fn save(fs: &impl UsageFs, path: &Path, totals: &Totals) -> io::Result<()>;

/// 파일마다 다음에 읽을 위치. 이번 실행 동안만 메모리에 둔다.
pub type Offsets = HashMap<String, u64>;

/// `source`의 새 줄을 읽어 ledger에 더하고, 읽기 성공과 실패를 표시한다. 한 파일이 실패해도 나머지는 읽는다.
pub async fn collect(
    fs: &impl UsageFs, ledger: &mut Ledger, offsets: &mut Offsets,
    agent: AgentKind, source: &Source, today: &str, day_of: impl Fn(i64) -> String,
);
```

**TS core** `features/setup-tabs/tabs.ts`

```ts
export type SetupTab = 'setup' | 'status';

/** 탭 줄을 보일지. 저장했거나 이번 실행에서 고른 값이 있으면 true다. */
export function hasTabs(state: SetupState): boolean;

/** 창이 열리거나 다시 보일 때의 탭. 이번 실행에서 시작 설정을 마쳤으면 'status', 아니면 'setup'이다. */
export function initialTab(state: SetupState): SetupTab;

/** 탭 줄에서 키를 눌렀을 때 고를 탭. 왼쪽과 오른쪽 화살표는 양 끝에서 돌고, Home과 End는 처음과 끝이다. 다른 키는 undefined다. */
export function tabForKey(current: SetupTab, key: string): SetupTab | undefined;
```

**TS core** `features/status/statusView.ts`

```ts
/** 세 자리마다 쉼표를 넣는다. */
export function formatCount(n: number): string;

/** nextLabel은 다음 레벨 기준값(예: '500'). Lv5면 '최고 레벨'이다. */
export type LevelView = {
  readonly level: string; // 'Lv2'
  readonly xp: string;
  readonly nextLabel: string;
  readonly isMax: boolean;
  readonly percent: number;
};
export function levelView(progress: LevelProgress): LevelView;

/** note는 누적이 0보다 크고 읽지 못한 기록이 있을 때 '일부 집계 안 됨'이다. */
export type UsageRow = {
  readonly agent: AgentKind;
  readonly label: string;
  readonly today: string;
  readonly total: string;
  readonly note?: string;
};
export type UsageView = { readonly today: string; readonly total: string; readonly rows: readonly UsageRow[] };

/** 누적이 0이고 읽지 못한 기록이 있는 에이전트는 today와 total이 모두 '집계 안 됨'이다. */
export function usageView(usage: UsageStatus): UsageView;

/** 고른 모델의 표시. 저장한 값을 그대로 쓰고 'default'만 '기본 모델'로 바꾼다. */
export function modelLabel(model: string): string;
```

**3D와 React** 미리보기. 자동 테스트를 쓰지 않고 작업마다 적은 방법으로 확인합니다.

```tsx
// scene/RoomStage.tsx
/** Canvas 안에 놓는 카메라, 조명, 방. children은 방 가운데 바닥이 원점인 방 좌표에 놓인다. */
export function RoomStage(props: { readonly children?: React.ReactNode }): React.JSX.Element;

// scene/Furniture.tsx
/** 레벨의 책상과 의자. 방 좌표에서 작은 창과 같은 자리에 놓인다. opacity는 매 프레임 읽는다. */
export function Furniture(props: { readonly level: Level; readonly opacity: RefObject<number> }): React.JSX.Element;

// scene/RoomPreview.tsx
/** 방과 레벨의 책상, 빈 의자. 바뀔 때만 다시 그린다. */
export default function RoomPreview(props: { readonly level: Level }): React.JSX.Element;

// features/status/StatusPanel.tsx
/** renderRoom은 받은 레벨(1~5)의 방 미리보기를 만든다. */
function StatusPanel(props: { readonly renderRoom: (level: number) => React.ReactNode }): React.JSX.Element;
```

### 결정

- **미리보기는 바뀔 때만 그립니다.** Canvas의 `frameloop`를 `demand`로 둡니다. 모델을 다 불러왔거나 레벨이 바뀔 때만 그리므로 가만히 있을 때는 GPU를 쓰지 않습니다.
- **상태 탭을 볼 때만 3D를 불러옵니다.** `RoomPreview`를 `lazy`로 나눠, 시작 설정만 하는 사용자는 약 1MB의 three.js 코드를 읽지 않습니다. 지금 레벨의 책상만 받고 다른 레벨의 책상은 미리 받지 않습니다.
- **레벨은 store가 아니라 prop으로 넘깁니다.** 상태 탭이 이미 받는 `LevelProgress`를 쓰면 레벨 숫자와 미리보기의 책상이 늘 같습니다.
- **미리 그린 그림 파일을 쓰지 않습니다.** 책상이나 방 모델을 바꿀 때마다 레벨 다섯 장을 다시 만들어야 합니다.
- **오류는 `PreviewSlot`의 error boundary가 막습니다.** 막지 않으면 모델 하나를 읽지 못해도 창 전체가 사라집니다. 오류는 콘솔에만 남깁니다.
- **미리보기는 마우스를 받지 않고 화면 읽기 프로그램에서 뺍니다.** 레벨은 바로 위에 글자로 있습니다.
- **섹션 간격은 28에서 16으로 줄입니다.** 상태 탭 스타일로 재 보니 이때 미리보기에 쓸 수 있는 높이가 147이라 140이 들어갑니다.

- **응답 ID로 중복을 거릅니다.** 이 Mac의 최근 Claude Code 기록 120개에서 한 응답이 여러 줄에 같은 사용량으로 적혔고, 응답 10,538개 가운데 153개는 이어 간 세션의 다른 파일에도 복사되어 있었습니다. 그래서 파일이 아니라 에이전트 전체에서 거릅니다.
- **Codex는 누적 합계가 바뀐 `token_count`만 셉니다.** 확인한 기록 하나에서 354개 가운데 17개가 같은 합계의 반복이었고, 나머지는 합계의 증가분이 `last_token_usage`와 모두 같았습니다.
- **응답 뒤에 오는 이벤트에서만 기록을 읽습니다.** 세션 시작과 질문 제출 때는 셀 응답이 없고, 새 세션은 기록 파일이 아직 없어 "집계 안 됨"이 잠깐 보일 수 있기 때문입니다.
- **이벤트를 받으면 바로, 1초 뒤, 2.5초 뒤에 읽습니다.** Claude Code 문서는 Stop 시점의 기록에 마지막 응답이 없을 수 있다고 알립니다. 같은 세션의 이벤트가 몰리면 예약을 하나로 합칩니다.
- **파일마다 읽은 위치를 기억합니다.** 처음 한 번만 전체를 훑고 그 뒤에는 늘어난 부분만 읽습니다. 이 Mac의 가장 큰 기록은 약 95MB입니다.
- **날짜는 30초마다 확인합니다.** 이벤트가 없어도 자정이 지나면 오늘 사용량이 0이 됩니다. 자정까지 한 번 기다리는 타이머는 컴퓨터가 잠들면 어긋납니다.
- **`LevelStatus`에 필드를 더하지 않고 `LevelProgress`를 따로 둡니다.** 작은 창은 레벨이 바뀔 때만 이벤트를 받고, 기존 테스트도 그대로 둘 수 있습니다.
- **설정 탭은 숨겨도 없애지 않습니다.** `Onboarding`을 계속 띄워 두고 `hidden`으로만 가려 보던 단계와 진행 중인 작업을 지킵니다. 상태 탭은 고를 때 띄웁니다.
- **`play-day-recap`의 기록 읽기와 합치지 않습니다.** 그쪽은 파일 전체에서 질문과 답변을 뽑고, 여기서는 늘어난 줄의 숫자만 봅니다.
- **`chrono`는 `clock` feature만 켭니다.** 시각 해석과 현지 날짜 계산에 씁니다.

### 위험

- [`menu-bar-setup-popup`이 archive되지 않으면 기준 스펙 FR-LEVEL-007과 어긋남] → 그 변경을 먼저 archive합니다. 구현과 테스트는 지금 코드의 동작을 기준으로 하므로 기다리지 않습니다.
- [대화 기록 형식은 두 에이전트 모두 안정된 인터페이스가 아님] → 해석하지 못하는 줄은 건너뜁니다. 형식이 바뀌면 파일은 읽히므로 "집계 안 됨" 없이 합계가 늘지 않습니다.
- [이 Mac에 Codex CLI가 없어 실제 훅의 경로 값을 확인하지 못함] → Codex 소스에는 `transcript_path`와 `agent_transcript_path`가 있고 null일 수 있습니다. null이면 "집계 안 됨"으로 보입니다. 작업 6.2에서 Codex가 있는 컴퓨터로 확인합니다.
- [서브에이전트가 끝나기 전에는 별도 기록의 경로를 모름] → `SubagentStop`에서 읽으므로 끝난 뒤에 한꺼번에 더해집니다.
- [마지막 이벤트를 받고 읽기 전에 앱을 끔] → 그 응답은 다음 실행에서도 세지 않습니다. 최대 2.5초 안의 응답입니다.
- [Codex 세션을 갈라내 기록이 새 파일로 복사되면서 시각이 새로 적힘] → 복사된 응답이 다시 더해질 수 있습니다. 작업 6.2에서 함께 확인합니다.
- [방과 가구를 옮기다가 작은 창의 모습이 달라짐] → 값과 순서를 바꾸지 않고 옮깁니다. 옮기기 전과 후의 작은 창을 같은 레벨에서 비교합니다.
- [`demand`로 두면 그림자를 켜기 전의 프레임이 그대로 남을 수 있음] → 가구의 메시를 레이아웃 Effect에서 모아, 첫 프레임 전에 그림자와 불투명도를 정합니다.
- [GPU가 바뀌거나 잠들어 WebGL 컨텍스트가 되살아나면 빈 화면으로 남을 수 있음] → `webglcontextrestored` 이벤트에서 다시 그립니다.
- [레벨이 오를 때 새 책상을 읽는 동안 책상과 의자가 잠깐 사라짐] → 앱 안의 파일이라 짧습니다. 방은 그대로 보입니다.

## 작업

### 1. 계산(core)

- [x] 1.1 `test-writer`가 `progress_of`의 테스트를 먼저 씁니다. 0점, 79.95점, 290점, 기준값 경계, 20,000점, 다음 레벨 전에는 100%가 아님. 확인: `pnpm test:rust` 실패 (FR-STATUS-004)
- [x] 1.2 `LevelProgress`와 `progress_of`를 구현합니다. 확인: 1.1 테스트 통과, `types/bindings/LevelProgress.ts` 생성 (FR-STATUS-004)
- [x] 1.3 `test-writer`가 `usage/domain/`의 `transcript`, `source`, `ledger`, `file` 테스트를 먼저 씁니다. 스펙의 토큰 예시, 여러 줄과 여러 파일의 같은 응답, 이번 실행 전 응답, 자정 경계, 읽지 못한 기록의 표시와 해제, 왕복 직렬화. 확인: `pnpm test:rust` 실패 (FR-USAGE-001, FR-USAGE-002, FR-USAGE-003, FR-USAGE-004, FR-USAGE-005, FR-USAGE-006, FR-USAGE-008)
- [x] 1.4 `Cargo.toml`에 `chrono`를 더하고 `usage/domain/`을 구현합니다. 확인: 1.3 테스트 통과, `UsageStatus.ts`와 `AgentUsage.ts` 생성, `pnpm lint:rust` 통과 (FR-USAGE-001, FR-USAGE-002, FR-USAGE-003, FR-USAGE-004, FR-USAGE-005, FR-USAGE-006, FR-USAGE-008)

### 2. 기록 읽기와 저장

- [x] 2.1 `test-writer`가 메모리 `UsageFs`로 `load`, `save`, `collect`의 테스트를 먼저 씁니다. 파일 없음, 깨진 파일 백업, 읽기 실패 때 파일을 두고 `writable: false`, 다 쓰이지 않은 마지막 줄, 다시 읽어도 늘지 않음, 일부 파일 실패, 저장 내용에 경로와 세션 ID가 없음. 확인: `pnpm test:rust` 실패 (FR-USAGE-003, FR-USAGE-005, FR-USAGE-006, FR-USAGE-007, FR-USAGE-008)
- [x] 2.2 `usage/store.rs`, `usage/collect.rs`, `NativeFs`의 `UsageFs`를 구현합니다. 확인: 2.1 테스트 통과 (FR-USAGE-003, FR-USAGE-005, FR-USAGE-006, FR-USAGE-007, FR-USAGE-008)
- [x] 2.3 `NativeFs::read_lines`를 임시 파일로 테스트합니다. 이어 읽기, 줄바꿈 없는 마지막 줄, 짧아진 파일, 50MB 파일을 3초 안에 읽음. 확인: `pnpm test:rust` 통과 (FR-USAGE-006, SC-USAGE-001)

### 3. 앱에 연결(Rust)

- [x] 3.1 `level_tracker`가 경험치가 바뀔 때마다 `level-progress`를 보내게 하고 `level_progress` 명령을 더합니다. 확인: `pnpm dev`에서 질문 하나를 보내면 1초 안에 이벤트가 오고, 작은 창의 레벨 표시는 그대로임 (FR-STATUS-008, SC-STATUS-001)
- [x] 3.2 `tasks/usage_tracker.rs`, 사용량 상태, `usage_status` 명령, `usage-changed` 이벤트를 만들고 `hook_server`가 이벤트를 넘기게 합니다. 확인: `pnpm dev`에서 Claude Code 응답이 끝난 뒤 3초 안에 `usage.json`의 합계가 늘고, 앱을 다시 켜도 이어짐 (FR-USAGE-001, FR-USAGE-004, FR-USAGE-007, SC-USAGE-001)
- [x] 3.3 `setup_state` 명령과 `onboarding-shown` 이벤트를 만듭니다. 확인: `selection.json`이 없거나 깨졌으면 `selection`이 없고, 숨은 창을 다시 열 때만 이벤트가 옴 (FR-STATUS-001, FR-STATUS-002, FR-STATUS-007)

### 4. 화면 계산과 api

- [x] 4.1 `test-writer`가 `tabs.ts`와 `statusView.ts`의 테스트를 먼저 씁니다. 확인: `pnpm test` 실패 (FR-STATUS-001, FR-STATUS-002, FR-STATUS-003, FR-STATUS-004, FR-STATUS-005, FR-STATUS-006, FR-STATUS-007)
- [x] 4.2 두 파일을 구현하고 `types/ipc.ts`와 `api/`에 새 이벤트와 명령을 더합니다. 확인: 4.1 테스트 통과, `pnpm typecheck`, `pnpm lint` 통과 (FR-STATUS-001, FR-STATUS-002, FR-STATUS-003, FR-STATUS-004, FR-STATUS-005, FR-STATUS-006, FR-STATUS-007)

### 5. 탭과 상태 화면

- [x] 5.1 `useStatus.ts`와 `StatusPanel.tsx`를 만듭니다. 레벨, 진행 막대, 오늘과 누적 토큰, 에이전트별 값, 작은 안내 문구, 고른 에이전트와 모델을 보여 줍니다. 확인: `pnpm typecheck`, `pnpm lint` 통과, 화면은 5.2에서 확인 (FR-STATUS-004, FR-STATUS-005, FR-STATUS-006, FR-STATUS-007, FR-STATUS-008)
- [x] 5.2 `SetupTabs.tsx`와 `useSetupTabs.ts`를 만들고 `windows/onboarding/App.tsx`에 붙입니다. 확인: `pnpm dev`에서 첫 실행에는 탭이 없음, 설정을 마치고 다시 열면 상태 탭이 먼저 보임, 탭을 오가도 고른 값이 남음, 화살표 키로 전환됨, 360×600 안에서 내용이 잘리지 않음 (FR-STATUS-001, FR-STATUS-002, FR-STATUS-003, FR-STATUS-004, FR-STATUS-005)

### 6. 마무리

- [x] 6.1 Claude Code로 서브에이전트를 쓰는 질문을 보내 합계를 대화 기록에서 따로 계산한 값과 비교합니다. 확인: 두 값이 같음 (FR-USAGE-002, FR-USAGE-003, FR-USAGE-005)
- [x] 6.2 (미확인. 실제 Codex로 확인하지 않고 넘어가기로 사람이 2026-12-23에 정함) Codex가 있는 컴퓨터에서 응답 하나를 받아 합계가 느는지, 갈라낸 세션이 두 번 세어지지 않는지 확인합니다. 다르면 멈추고 사람에게 알립니다. 확인: Codex 행의 숫자와 기록의 값이 같음 (FR-USAGE-002, FR-USAGE-003, FR-USAGE-006)
- [x] 6.3 PR CI와 같은 명령을 모두 돌립니다. 확인: `pnpm format:check`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm format:check:rust`, `pnpm lint:rust`, `pnpm test:rust` 통과 (SC-STATUS-001, SC-USAGE-001)

### 7. 방과 책상 미리보기

- [x] 7.1 `RoomStage.tsx`와 `Furniture.tsx`로 카메라, 조명, 방, 책상, 의자를 옮기고 `BuddyScene.tsx`가 쓰게 합니다. 확인: `pnpm typecheck`, `pnpm lint`, `pnpm test` 통과, 레벨 1~5에서 작은 창의 방과 가구가 옮기기 전과 같음 (FR-STATUS-009)
- [x] 7.2 `RoomPreview.tsx`를 만듭니다. 확인: 레벨 1~5마다 그 레벨의 책상과 빈 의자가 작은 창과 같은 각도로 보이고 캐릭터가 없음, 멈춰 있을 때 새 프레임을 그리지 않음 (FR-STATUS-009)
- [x] 7.3 `PreviewSlot.tsx`를 만들어 `StatusPanel.tsx`와 `windows/onboarding/App.tsx`에 붙이고 간격을 줄입니다. `tabs.ts`의 `initialTab` 설명을 바뀐 스펙에 맞춥니다. 확인: 360×600에서 스크롤 없이 모든 항목이 보임, 끌어도 각도가 그대로임, 모델 파일을 막으면 같은 높이의 자리만 비고 나머지는 보임 (FR-STATUS-002, FR-STATUS-009)
- [x] 7.4 격리된 데이터 폴더로 실행한 앱에서 확인합니다. 확인: 상태 탭을 보는 동안 경험치가 80을 넘으면 창을 다시 열지 않아도 레벨 숫자와 책상이 레벨 2로 바뀜, 작은 창에 책상이 없을 때도 미리보기에는 보임, 저장한 설정으로 바로 켠 뒤 열면 상태 탭이 먼저 보임 (FR-STATUS-001, FR-STATUS-002, FR-STATUS-008, FR-STATUS-009)
- [x] 7.5 `pnpm tauri build --no-bundle`로 만든 앱에서 미리보기가 CSP에 막히지 않고 텍스처까지 보이는지 확인하고, PR CI와 같은 명령을 모두 돌립니다. 확인: 미리보기가 개발 모드와 같음, `pnpm format:check`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm format:check:rust`, `pnpm lint:rust`, `pnpm test:rust` 통과 (FR-STATUS-009)
