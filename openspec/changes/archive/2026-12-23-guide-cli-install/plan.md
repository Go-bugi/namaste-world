# Plan

spec-hash: 4e64cb965b5ebce0

## 설계

### 층 배치

| 층 | 위치 | 내용 |
| --- | --- | --- |
| core(Rust) | `src-tauri/src/agent/domain/model.rs` | `InstallSource` 추가. `AgentStatus::Installed`와 `Found`에 `source` 추가 |
| core(Rust) | `src-tauri/src/agent/domain/assemble.rs` | 여러 실행 파일 중 쓸 것을 고르는 `pick_found`. `search_dirs`의 Windows 기본 폴더에 Codex 설치 폴더 추가. `entries_for`가 `source`를 옮김. `newest_desktop_claude`는 먼저 작성한 코드를 그대로 씀 |
| core(Rust) | `src-tauri/src/agent/domain/parse.rs` | `parse_probe_output`이 같은 에이전트의 여러 줄에서 `pick_found`로 고름 |
| shell(Rust) | `src-tauri/src/agent/detect.rs` | 비공개 `join_all`을 `pub(crate)`로 바꿔 `platform/`에서도 씀 |
| IO(Rust) | `src-tauri/src/platform/native.rs` | 찾은 실행 파일 모두의 버전을 동시에 읽고 `pick_found`로 고름. 터미널용이 하나도 없을 때만 데스크톱 앱이 받아 둔 것을 확인 |
| IO(Rust) | `src-tauri/src/platform/windows.rs` | 데스크톱 앱이 받아 둔 파일 찾기(먼저 작성한 코드). WSL 프로브 스크립트가 버전을 읽을 때까지 다음 파일을 확인 |
| core(TS) | `src/renderer/src/features/onboarding/domain/installGuide.ts`(새 파일) | 설치 명령, 감지 단계의 설치 안내 계산과 문구 |
| core(TS) | `features/onboarding/domain/login.ts` | `loginGuide`가 `source`를 받아 설치 명령과 다시 감지 문구를 더함 |
| core(TS) | `features/onboarding/domain/selection.ts` | `AgentChoice`에 `source` 추가 |
| React | `features/onboarding/CommandRow.tsx`(새 파일) | 명령과 복사 버튼 한 줄. `LoginStep`에 있던 것을 옮겨 두 단계가 같이 씀 |
| React | `features/onboarding/DetectionStep.tsx`, `LoginStep.tsx`, `assets/onboarding.css` | 안내 표시 |

store, 3D, 빌드와 앱 설정은 바꾸지 않습니다.

### 타입과 경계

ts-rs로 내보내는 타입입니다. `pnpm test:rust`로 `types/bindings/`를 다시 만듭니다.

```rust
// agent/domain/model.rs
/// 감지한 실행 파일이 어디에서 왔는가(FR-AGENT-003).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum InstallSource {
    /// 사용자가 터미널에서 쓰려고 설치한 것
    Terminal,
    /// Claude 데스크톱 앱이 받아 둔 것. 터미널에는 `claude` 명령이 없다
    DesktopApp,
}

pub enum AgentStatus {
    Installed { path: String, version: String, source: InstallSource },
    // 나머지는 그대로
}

/// Rust 안에서만 쓴다
pub struct Found {
    pub path: String,
    pub version_output: Option<String>,
    pub source: InstallSource,
}
```

TS에서는 `{ status: 'installed', path, version, source: 'terminal' | 'desktopApp' }`가 됩니다. 새 명령, 이벤트, capability 권한은 없습니다.

### 시그니처

Rust core:

```rust
// agent/domain/assemble.rs
/// 찾은 순서대로 받은 실행 파일 가운데 쓸 것 하나(FR-AGENT-001).
/// `version_output`에서 버전을 읽을 수 있는(`parse_version`이 Some) 첫 번째. 하나도 없으면 맨 앞의 것이고,
/// 이때 `entries_for`가 Failed(VersionUnreadable)로 바꾼다. 비어 있으면 None.
pub fn pick_found(candidates: Vec<Found>) -> Option<Found>;

/// 시그니처는 그대로. Windows 기본 폴더의 순서는 `%USERPROFILE%\.local\bin`, `%APPDATA%\npm`,
/// `%LOCALAPPDATA%\Microsoft\WinGet\Links`, `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`이다.
pub fn search_dirs(os: HostOs, path_env: &str, home: &Path, app_data: Option<&Path>, local_app_data: Option<&Path>) -> Vec<PathBuf>;

/// 시그니처는 그대로. Installed의 `source`는 `Found`의 `source`다.
pub fn entries_for(environment: &Environment, probe: &EnvProbe) -> Vec<AgentEntry>;

/// 데스크톱 앱이 받아 둔 `.../claude-code/<버전>/.../claude.exe` 가운데 버전이 가장 높은 것. 버전은 숫자로 비교한다.
/// 버전을 읽을 수 없는 경로는 빼고, 남은 것이 없으면 None.
pub fn newest_desktop_claude(files: Vec<PathBuf>) -> Option<PathBuf>;

// agent/domain/parse.rs
/// 시그니처와 줄 형식은 그대로. 같은 에이전트가 여러 줄이면 줄 순서대로 `pick_found`에 넘겨 하나를 고른다.
/// `source`는 항상 Terminal이다.
pub fn parse_probe_output(stdout: &str, marker: &str) -> BTreeMap<AgentKind, Found>;
```

Rust IO:

```rust
// platform/native.rs
/// 시그니처는 그대로. 에이전트마다 `PATH`와 기본 폴더에 있는 실행 파일 모두의 버전을 동시에 읽고 `pick_found`로 고른다.
/// Claude Code를 하나도 찾지 못했을 때만 `desktop_claude`의 버전을 읽어 DesktopApp으로 넣는다.
pub async fn probe_native(os: HostOs, env: &ShellEnv, home: &Path, app_data: Option<&Path>, local_app_data: Option<&Path>, desktop_claude: Option<PathBuf>) -> BTreeMap<AgentKind, Found>;
```

TS core:

```ts
// features/onboarding/domain/installGuide.ts
/** 앱이 도는 OS. 감지 결과의 환경 중 WSL이 아닌 것이다. */
export type HostKind = 'macos' | 'windows';

/** 공식 설치 스크립트를 실행하는 명령. FR-START-014 */
export function installCommand(agent: AgentKind, host: HostKind): string;

export type InstallGuideItem = {
  readonly agent: AgentKind;
  /** 'Claude Code' | 'Codex' */
  readonly label: AgentLabel;
  readonly command: string;
  /** 버전 확인 실패일 때만: `설치된 ${label}의 버전을 확인할 수 없습니다. 최신 버전으로 업데이트하거나, 제거한 뒤 다시 설치해 주세요.` */
  readonly note?: string;
};

export type InstallGuide = {
  /** entries 순서. 항상 하나 이상 */
  readonly items: readonly InstallGuideItem[];
  /** 멈춤인 항목이 있을 때만: `WSL에 이미 설치했다면 다시 감지만 눌러 주세요.` */
  readonly stoppedNote?: string;
};

/**
 * 감지 단계의 설치 안내. FR-START-014
 * 설치됨인 항목이 하나라도 있으면(WSL 포함) undefined.
 * 앱이 도는 OS의 항목 중 notInstalled이거나 failed(versionUnreadable)인 에이전트마다 item 하나.
 * 해당하는 에이전트가 없으면(모두 시간 초과 등) undefined. WSL 항목은 item이 되지 않는다.
 */
export function installGuide(detection: Detection): InstallGuide | undefined;

// features/onboarding/domain/login.ts
export type LoginGuide = {
  readonly command: string;
  readonly where: string;
  /** 데스크톱 앱이 받아 둔 Claude Code일 때만. 로그인 명령보다 먼저 보여 준다 */
  readonly install?: {
    readonly command: string;
    /** `그래도 로그인 안 됨으로 나오면 감지 단계로 돌아가 다시 감지를 눌러 주세요.` */
    readonly retryNote: string;
  };
};

/**
 * 로그인 안 됨일 때만 안내를 준다. FR-START-009
 * source가 'desktopApp'이면 where는 '새 터미널'이고 install에 Windows용 Claude Code 설치 명령을 담는다.
 * 'terminal'이면 install이 없고 지금과 같다.
 */
export function loginGuide(agent: AgentKind, environment: Environment, status: LoginStatus, source: InstallSource): LoginGuide | undefined;

// features/onboarding/domain/selection.ts
/** 설치됨 항목의 source를 그대로 옮긴다. 나머지 필드는 그대로. */
export type AgentChoice = { /* 기존 필드 */ readonly source: InstallSource };
```

`installCommand`가 돌려주는 값:

| | Claude Code | Codex |
| --- | --- | --- |
| Windows | `powershell -ExecutionPolicy ByPass -c "irm https://claude.ai/install.ps1 \| iex"` | `powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 \| iex"` |
| macOS | `curl -fsSL https://claude.ai/install.sh \| bash` | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` |

표에서는 `|`를 `\|`로 적었습니다. 실제 값에는 역슬래시가 없습니다.

### 결정

- **출처를 boolean이 아니라 enum으로 둡니다.** `installed`에만 들어가므로 설치되지 않은 항목에 출처가 붙는 상태를 만들 수 없습니다. 경로 모양으로 화면에서 추측하는 방법은 데스크톱 앱이 폴더 구조를 바꾸면 틀려서 쓰지 않습니다.
- **버전 읽기를 동시에 합니다.** 버전 하나에 3초까지 걸리므로 차례로 읽으면 파일이 늘어날 때 감지 상한 10초를 넘깁니다. 동시에 읽으면 파일 수와 상관없이 3초 안에 끝납니다. 데스크톱 앱 것은 터미널용 파일이 없을 때만 읽으므로 더해도 시간이 늘지 않습니다.
- **WSL은 차례로 확인합니다.** 스크립트 하나로 도는 구조를 유지하려는 것입니다. 숫자가 든 버전 출력을 얻으면 바로 멈추고, `readlink -f` 결과가 이미 확인한 파일이면 건너뜁니다(`/bin`과 `/usr/bin`이 같은 배포판이 많음).
- **Codex 설치 폴더를 기본 폴더에 더합니다.** 공식 설치 스크립트는 `PATH`를 바꾸지만 이미 켜진 앱은 새 `PATH`를 받지 못합니다. Claude Code와 macOS의 Codex가 설치되는 `~/.local/bin`은 이미 기본 폴더에 있습니다.
- **앱이 도는 OS는 감지 결과의 환경으로 정합니다.** OS를 알려 주는 명령을 새로 만들지 않아도 됩니다.
- **다시 감지 중에는 따로 처리하지 않습니다.** 화면은 이전 결과를 그대로 들고 있으므로, 안내도 그 결과로 계산하면 그대로 보입니다.

### 위험

- [데스크톱 앱의 실행 파일이 터미널용 CLI의 로그인을 읽지 못할 수 있음] → 두 실행 파일의 설정 폴더가 같은 것만 확인했습니다. verify 단계에서 실제 로그인으로 확인하고, 읽지 못하면 FR-START-009의 시나리오를 고치러 specs로 돌아갑니다. 그 경우에도 다시 감지 문구가 있어 사용자가 막히지는 않습니다.
- [데스크톱 앱이 폴더 구조를 바꿀 수 있음] → 공개된 약속이 아닌 위치입니다. 바뀌면 설치되지 않음으로 나오고 설치 안내가 보이므로 시작 설정은 계속할 수 있습니다.
- [앱이 켜져 있는 동안 데스크톱 앱이 업데이트되어 감지한 경로가 사라질 수 있음] → 다시 감지하면 새 경로를 찾습니다. 로그인 확인은 지금처럼 확인 실패로 나옵니다.
- [WSL에서 응답하지 않는 서로 다른 파일이 많으면 10초를 넘김] → 지금처럼 그 배포판만 시간 초과로 나옵니다(FR-AGENT-005, SC-AGENT-001).
- [`menu-bar-setup-popup`이 창 너비를 360으로 줄임] → 긴 설치 명령은 `overflow-wrap: anywhere`로 줄을 바꿉니다. 두 변경이 합쳐진 뒤 화면을 다시 확인합니다.
- [설치 스크립트 주소가 바뀔 수 있음] → 명령을 `installGuide.ts` 한 곳에만 둡니다.

## 작업

### 1. 감지 결과에 출처 담기

- [x] 1.1 `InstallSource`, `pick_found`, `entries_for`의 `source`, `search_dirs`의 Codex 폴더, `newest_desktop_claude` 테스트를 `test-writer`가 쓴다. 기존 테스트의 `Found`와 `Installed`에도 `source`를 더한다. 확인: 새 동작의 테스트가 실패함 (FR-AGENT-001, FR-AGENT-003)
- [x] 1.2 `model.rs`, `assemble.rs`를 구현하고 `pnpm test:rust`로 `types/bindings/`를 다시 만든다. 확인: 1.1의 테스트가 통과하고 `AgentStatus.ts`에 `source`가 있음 (FR-AGENT-001, FR-AGENT-003)

### 2. 실행 파일이 여럿일 때 고르기

- [x] 2.1 `parse_probe_output`의 여러 줄 처리와, 임시 폴더로 `AgentHost::probe`를 부르는 Windows 테스트(앞쪽 파일의 버전을 읽지 못함, 데스크톱 앱 것만 있음, 둘 다 있음, 터미널용의 버전을 읽지 못함)를 `test-writer`가 쓴다. 확인: 새 동작의 테스트가 실패함 (FR-AGENT-001, FR-AGENT-003)
- [x] 2.2 `parse.rs`와 `platform/native.rs`를 구현한다. 확인: 2.1의 테스트가 통과하고, 응답하지 않는 파일이 둘이어도 `probe_native`가 4초 안에 끝남 (FR-AGENT-001, SC-AGENT-001)
- [x] 2.3 `platform/windows.rs`의 WSL 프로브 스크립트를 고친다. 확인: 스크립트를 `sh`로 직접 실행해, 앞쪽 파일의 버전을 읽지 못하면 다음 파일의 줄도 나오고 같은 파일은 한 번만 확인함 (FR-AGENT-001)

### 3. 안내 계산

- [x] 3.1 `installGuide.ts`, `loginGuide`, `agentChoices` 테스트를 `test-writer`가 쓴다. 기존 TS 테스트의 `installed` 값에도 `source`를 더한다. 확인: 새 동작의 테스트가 실패함 (FR-START-009, FR-START-014)
- [x] 3.2 `installGuide.ts`, `login.ts`, `selection.ts`를 구현한다. 확인: `pnpm test` 통과 (FR-START-009, FR-START-014)

### 4. 화면에 연결

- [x] 4.1 `CommandRow.tsx`를 만들고 `LoginStep`이 쓰게 한다. 데스크톱 앱 것이면 설치 명령, 로그인 명령, 다시 감지 문구 순서로 보여 준다. 확인: 화면에서 순서와 복사 버튼, 복사됨 표시를 봄 (FR-START-009)
- [x] 4.2 `DetectionStep`에 설치 안내를 보여 준다. 확인: 설치된 에이전트가 없는 결과에서 안내가 보이고, 다시 감지하는 동안 그대로 있으며, 설치됨이 나오면 사라짐 (FR-START-014)
- [x] 4.3 PR CI와 같은 검사를 모두 돌린다. 확인: `format:check`, `lint`, `test`, `build`, `format:check:rust`, `lint:rust`, `test:rust`, `sdd:check` 통과 (FR-AGENT-001, FR-AGENT-003, FR-START-009, FR-START-014)
