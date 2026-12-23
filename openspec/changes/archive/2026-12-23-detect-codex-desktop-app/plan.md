# Plan

spec-hash: eac9336e815b9406

## 설계

### 층 배치

| 층 | 위치 | 내용 |
| --- | --- | --- |
| core(Rust) | `src-tauri/src/agent/domain/assemble.rs` | Codex 데스크톱 앱 안의 실행 파일 위치를 만드는 `windows_codex_app_files`, `macos_codex_app_files` 추가. `newest_desktop_claude`는 코드를 바꾸지 않고 macOS 경로에도 씀 |
| core(Rust) | `src-tauri/src/agent/domain/model.rs` | `InstallSource::DesktopApp`의 문서 주석을 두 에이전트에 맞게 고침. 모양은 그대로 |
| IO(Rust) | `src-tauri/src/platform/native.rs` | `probe_native`가 에이전트마다 데스크톱 앱에 든 파일을 받음. macOS와 Windows가 같이 쓰는 `subdirs`를 `windows.rs`에서 옮겨 옴 |
| IO(Rust) | `src-tauri/src/platform/windows.rs` | Store로 설치한 Codex 앱의 설치 폴더 조회 |
| IO(Rust) | `src-tauri/src/platform/macos.rs` | Claude 데스크톱 앱이 받아 둔 파일 찾기, Codex 데스크톱 앱에 든 파일을 `probe_native`에 넘기기 |
| core(TS) | `src/renderer/src/features/onboarding/domain/login.ts` | `loginGuide`가 설치 명령을 앱이 도는 OS에 맞춰 고름 |
| 빌드 설정 | `src-tauri/Cargo.toml`, `Cargo.lock` | Windows 전용 의존성 `windows` 0.62(`Win32_Storage_Packaging_Appx`). Tauri가 이미 쓰는 버전 |

React 컴포넌트, store, 3D는 바꾸지 않습니다. `LoginStep`은 `loginGuide`의 결과를 그대로 보여 주므로 고칠 것이 없습니다.

### 타입과 경계

TS로 내보내는 타입의 모양, Rust 명령, 이벤트, capability 권한은 바뀌지 않습니다. `InstallSource.ts`는 문서 주석만 바뀌므로 `pnpm test:rust`로 다시 만들어 함께 커밋합니다.

### 시그니처

Rust core:

```rust
// agent/domain/assemble.rs

/// Store로 설치한 Codex 데스크톱 앱의 설치 폴더마다 그 안의 Codex 실행 파일 위치.
/// `<설치 폴더>\app\resources\codex.exe`. 순서는 입력 순서 그대로이고, 입력이 비면 빈 목록.
/// 파일이 실제로 있는지는 보지 않는다. 경로는 `Path::join`으로 만든다.
pub fn windows_codex_app_files(package_dirs: &[PathBuf]) -> Vec<PathBuf>;

/// macOS에서 Codex 데스크톱 앱에 든 Codex 실행 파일이 있을 수 있는 위치. 파일이 실제로 있는지는 보지 않는다.
/// 순서: /Applications/ChatGPT.app, /Applications/Codex.app, <home>/Applications/ChatGPT.app, <home>/Applications/Codex.app
/// 각각 뒤에 `Contents/Resources/codex`를 붙인다.
pub fn macos_codex_app_files(home: &Path) -> Vec<PathBuf>;

/// 시그니처와 동작은 그대로. macOS의 `.../claude-code/<버전>/claude.app/Contents/MacOS/claude`와
/// `.../claude-code/<버전>/claude`에서도 버전이 가장 높은 것을 고른다.
pub fn newest_desktop_claude(files: Vec<PathBuf>) -> Option<PathBuf>;
```

Rust IO:

```rust
// platform/native.rs

/// 데스크톱 앱에 든 실행 파일의 후보. 없는 에이전트는 맵에 없거나 빈 목록이다.
pub type DesktopFiles = BTreeMap<AgentKind, Vec<PathBuf>>;

/// `desktop_claude: Option<PathBuf>`가 `desktop: DesktopFiles`로 바뀐다. 나머지 인자와 반환값은 그대로.
/// 에이전트마다 `PATH`와 기본 폴더에 실행 파일이 하나도 없을 때만 `desktop`의 후보 중 있는 파일을 확인한다.
/// 후보가 여럿이면 버전을 동시에 읽어 `pick_found`로 고르고, `source`는 DesktopApp이다.
/// 있는 파일이 하나도 없으면 그 에이전트는 반환값에 없다(설치되지 않음).
pub async fn probe_native(os: HostOs, env: &ShellEnv, home: &Path, app_data: Option<&Path>, local_app_data: Option<&Path>, desktop: DesktopFiles) -> BTreeMap<AgentKind, Found>;

// platform/windows.rs
pub struct AgentHost {
    // 기존 필드(env, home, app_data, local_app_data)는 그대로
    /// Codex 데스크톱 앱의 설치 폴더를 조회하는 함수. 감지할 때마다 부른다. 조회하지 못하면 빈 목록이다.
    /// `AgentHost::new`는 실제 조회 함수를 넣고, 테스트는 임시 폴더를 돌려주는 함수를 넣는다.
    codex_app_dirs: fn() -> Vec<PathBuf>,
}
```

TS core:

```ts
// features/onboarding/domain/login.ts
/**
 * 시그니처는 그대로. source가 'desktopApp'이면 where는 '새 터미널'이고,
 * install.command는 installCommand(agent, environment.kind)다(environment.kind는 'windows'나 'macos').
 * 데스크톱 앱에 든 것은 WSL에서 감지하지 않으므로, WSL이면 source와 상관없이 install이 없고 지금과 같은 안내를 준다.
 */
export function loginGuide(
  agent: AgentKind,
  environment: Environment,
  status: LoginStatus,
  source: InstallSource,
): LoginGuide | undefined;
```

### 결정

- **Windows에서는 패키지 조회 API로 위치를 찾습니다.** `GetPackagesByPackageFamily`로 패키지 패밀리 `OpenAI.Codex_2p2nqsd0c76g0`를 찾고 `GetPackagePathByFullName`으로 설치 폴더를 읽습니다. `WindowsApps` 폴더는 일반 사용자가 목록을 볼 수 없고, 폴더 이름에는 앱 버전이 들어 있어 고정 경로를 쓸 수 없습니다. 이 PC에서 관리자 권한 없이 약 11ms에 폴더를 얻었습니다. PowerShell의 `Get-AppxPackage`는 프로세스를 띄워 더 느려서 쓰지 않습니다.
- **조회는 감지할 때마다 새로 합니다.** 앱이 업데이트되어 폴더가 바뀌어도 다시 감지하면 새 위치를 찾습니다.
- **조회에 1초 제한을 둡니다.** `spawn_blocking`으로 부르고, 1초를 넘기거나 오류가 나면 빈 목록으로 봅니다. 버전 읽기 3초를 더해도 감지 상한 10초 안에 끝나고, Claude Code의 결과에 영향이 없습니다.
- **조회 함수를 `AgentHost`의 필드로 둡니다.** 테스트를 돌리는 PC에 Codex 데스크톱 앱이 있는지에 따라 결과가 달라지지 않게 하려는 것입니다.
- **macOS에서는 정해진 위치만 봅니다.** Codex 데스크톱 앱은 이름이 `Codex.app`인 것과 `ChatGPT.app`인 것이 있어 둘 다 봅니다. Codex가 들어 있지 않은 `ChatGPT.app`은 파일이 없으므로 저절로 빠집니다. Claude Code는 `~/Library/Application Support/Claude/claude-code/<버전>/`에서 찾습니다. 옆의 `claude-code-vm` 폴더에는 macOS에서 실행할 수 없는 Linux용 파일이 있어 보지 않습니다.

### 위험

- [macOS의 위치를 실제 Mac에서 확인하지 못함] → 사용자 신고와 다른 도구의 코드에서 본 위치입니다. 틀리면 지금처럼 설치되지 않음으로 나오고 설치 안내가 보입니다. Mac에서 확인하기 전까지 verify에 확인하지 못한 것으로 적습니다.
- [`platform/`은 PR CI에서 컴파일되지 않음] → CI가 Linux에서만 돕니다. `windows.rs`와 `native.rs`는 이 Windows PC에서 테스트합니다. `macos.rs`는 Mac에서 컴파일해야 하므로, 위치 계산을 core로 빼서 `macos.rs`에 남는 코드를 줄입니다.
- [Codex 데스크톱 앱에서 한 작업이 앱의 훅을 실행하지 않을 수 있음] → 데스크톱 앱(Windows)에서 훅이 실행되지 않는다는 사용자 신고가 있습니다. verify에서 확인해 기록합니다. 실행되지 않아도 감지, 로그인 확인, 모델 조회는 동작합니다.
- [앱이 켜져 있는 동안 데스크톱 앱이 업데이트되면 감지한 경로가 사라짐] → 로그인 확인은 확인 실패로 나오고, 다시 감지하면 새 경로를 찾습니다. Claude Code와 같습니다.
- [패키지 패밀리 이름이나 앱 안의 폴더 구조가 바뀔 수 있음] → 공개된 약속이 아닌 위치입니다. 바뀌면 설치되지 않음으로 나옵니다. 이름과 위치를 각각 한 곳에만 둡니다.

## 작업

### 1. 데스크톱 앱 안의 위치 계산

- [x] 1.1 `windows_codex_app_files`, `macos_codex_app_files`의 시그니처를 본문 없이(`todo!()`) 만들고, `test-writer`가 두 함수와 `newest_desktop_claude`의 macOS 경로 테스트를 쓴다. 확인: 새 함수의 테스트가 실패함 (FR-AGENT-001, FR-AGENT-019)
- [x] 1.2 두 함수를 구현하고 `InstallSource`의 문서 주석을 고친 뒤 `pnpm test:rust`로 `types/bindings/`를 다시 만든다. 확인: 1.1의 테스트가 통과하고 `InstallSource.ts`는 주석만 바뀜 (FR-AGENT-003, FR-AGENT-019)

### 2. 감지에 연결

- [x] 2.1 `probe_native`의 인자를 `DesktopFiles`로 바꾸고 `AgentHost`에 `codex_app_dirs`를 더한다. 이 단계에서는 Codex 후보를 쓰지 않고 지금 동작을 유지한다. `test-writer`가 기존 테스트를 새 시그니처에 맞추고, 데스크톱 앱에 든 Codex의 테스트(그것만 있음, 터미널용도 있음, 터미널용의 버전을 읽지 못함, 데스크톱 앱 것의 버전을 읽지 못함, 조회 결과가 없음, 설치 폴더가 바뀐 뒤 다시 감지)를 쓴다. 확인: 새 동작의 테스트가 실패하고 기존 테스트는 통과함 (FR-AGENT-001, FR-AGENT-003, FR-AGENT-019)
- [x] 2.2 `native.rs`가 에이전트마다 데스크톱 앱의 후보를 확인하게 한다. 확인: 이 Windows PC에서 2.1의 테스트가 통과함 (FR-AGENT-001, FR-AGENT-003, FR-AGENT-019)
- [x] 2.3 `Cargo.toml`에 `windows` 의존성을 더하고 `windows.rs`에 패키지 조회를 구현한다. 확인: Codex 데스크톱 앱만 있는 이 PC에서 실제 조회로 감지해 Codex가 설치됨(`desktopApp`)으로 나오고, 감지가 10초 안에 끝남 (FR-AGENT-019, SC-AGENT-001)
- [x] 2.4 `macos.rs`가 Claude Code와 Codex의 후보를 `probe_native`에 넘기게 한다. 확인: Mac에서 `pnpm lint:rust`와 `pnpm test:rust` 통과. Mac이 없으면 컴파일하지 못했다고 verify에 적음 (FR-AGENT-001, FR-AGENT-019)

### 3. 로그인 안내에 연결

- [x] 3.1 `loginGuide` 테스트를 `test-writer`가 쓴다(Windows의 Codex, macOS의 Claude Code와 Codex). 확인: macOS 테스트가 실패함 (FR-START-009)
- [x] 3.2 `login.ts`가 앱이 도는 OS에 맞는 설치 명령을 고르게 한다. 확인: `pnpm test` 통과 (FR-START-009)
- [x] 3.3 PR CI와 같은 검사를 모두 돌린다. 확인: `format:check`, `lint`, `test`, `build`, `format:check:rust`, `lint:rust`, `test:rust`, `sdd:check` 통과 (FR-AGENT-001, FR-AGENT-003, FR-AGENT-019, FR-START-009)
