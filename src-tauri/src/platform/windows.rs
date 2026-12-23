use super::native::{probe_native, subdirs, DesktopFiles};
use super::process;
use crate::agent::detect::DETECTION_LIMIT;
use crate::agent::domain::assemble::{newest_desktop_claude, windows_codex_app_files};
use crate::agent::domain::model::{EnvProbe, Environment, FailureReason, HostOs, Target};
use crate::agent::domain::parse::{parse_distro_list, parse_probe_output};
use crate::agent::host::Host;
use crate::shell::choice::git_bash_candidates;
use crate::shell::env::{parse_env_json, reads_shell, shell_env_outcome, ShellRun};
use crate::shell::model::{ShellEnv, ShellEnvFailure, ShellKind};
use crate::shell::wsl::{
    after_fence, login_shell_script, parse_config_path, shell_quote, ConfigPath, CONFIG_PATH_SCRIPT,
};
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::path::PathBuf;
use std::time::Duration;
use tokio::process::Command;
use windows::core::{HSTRING, PWSTR};
use windows::Win32::Foundation::{ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS};
use windows::Win32::Storage::Packaging::Appx::{
    GetPackagePathByFullName, GetPackagesByPackageFamily,
};

/// `wsl.exe -l`에 주는 시간.
const WSL_LIST_LIMIT: Duration = Duration::from_secs(3);
/// Codex 데스크톱 앱의 설치 폴더 조회에 주는 시간.
const CODEX_APP_LIMIT: Duration = Duration::from_secs(1);
/// Microsoft Store로 설치한 Codex 데스크톱 앱의 패키지 패밀리 이름.
const CODEX_APP_FAMILY: &str = "OpenAI.Codex_2p2nqsd0c76g0";
const PROBE_MARKER: &str = "__NAMASTE_AGENT__";
const ENV_MARKER: &str = "__NAMASTE_ENV__";
/// WSL 로그인 셸 설정 파일이 찍은 출력과 명령 출력을 가르는 줄.
const FENCE_MARKER: &str = "__NAMASTE_FENCE__";

// ---------------------------------------------------------------- 셸 환경

/// Windows는 셸 선택 단계에서 다음을 누를 때 감지한다(FR-AGENT-007, FR-START-013).
pub const DETECT_AT_STARTUP: bool = false;

/// 환경 변수 전체를 `<마커>{JSON}<마커>`로 찍는 PowerShell 스크립트. 큰따옴표와 `/`를 쓰지 않아
/// Git Bash가 Windows 프로그램에 인자를 넘길 때 바꾸지 않는다.
fn env_json_script() -> String {
    format!(
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $e=@{{}}; Get-ChildItem Env: | ForEach-Object {{ $e[$_.Name]=$_.Value }}; [Console]::Out.Write('{ENV_MARKER}' + ($e | ConvertTo-Json -Compress) + '{ENV_MARKER}')"
    )
}

/// 고른 셸의 설정 파일을 읽은 환경(FR-AGENT-014). 명령 프롬프트는 셸을 띄우지 않고 앱 환경을 그대로 쓴다.
/// PowerShell은 7(`pwsh.exe`)을 먼저 띄워 보고, 띄우지 못하면 Windows PowerShell을 쓴다.
/// Git Bash는 대화형 로그인 셸 안에서 `powershell.exe -NoProfile`로 환경을 찍어 Windows 모양의 값을 읽는다.
pub async fn read_shell_env(shell: ShellKind) -> (ShellEnv, Option<ShellEnvFailure>) {
    let app = super::app_vars();
    let run = match shell {
        _ if !reads_shell(shell) => return (ShellEnv::new(app), None),
        ShellKind::GitBash => match git_bash_path() {
            Some(bash) => {
                let mut command = Command::new(bash);
                command.arg("-ilc").arg(format!(
                    "powershell.exe -NoLogo -NoProfile -NonInteractive -Command {}",
                    shell_quote(&env_json_script())
                ));
                process::shell_run(process::run_checked(command, super::SHELL_ENV_LIMIT).await)
            }
            None => ShellRun::LaunchFailed,
        },
        ShellKind::PowerShell | ShellKind::Cmd => {
            // 명령 프롬프트는 위에서 끝나므로 여기는 PowerShell이다
            let first = powershell_run("pwsh.exe").await;
            if first == ShellRun::LaunchFailed {
                powershell_run("powershell.exe").await
            } else {
                first
            }
        }
    };
    shell_env_outcome(
        &app,
        run,
        |stdout| parse_env_json(&String::from_utf8_lossy(stdout), ENV_MARKER),
        true,
    )
}

/// 프로필을 읽는 PowerShell로 환경을 찍는다.
async fn powershell_run(program: &str) -> ShellRun {
    let mut command = Command::new(program);
    command
        .args(["-NoLogo", "-NonInteractive", "-Command"])
        .arg(env_json_script());
    process::shell_run(process::run_checked(command, super::SHELL_ENV_LIMIT).await)
}

/// Git for Windows의 `bash.exe`. 흔한 설치 폴더와 `PATH`의 `Git\cmd`에서 찾는다.
fn git_bash_path() -> Option<PathBuf> {
    let var = |name: &str| std::env::var(name).ok();
    let program_files: Vec<String> = ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"]
        .into_iter()
        .filter_map(var)
        .collect();
    let dirs: Vec<&str> = program_files.iter().map(String::as_str).collect();
    let local = var("LOCALAPPDATA");
    let path_env = var("PATH").unwrap_or_default();
    git_bash_candidates(&dirs, local.as_deref(), &path_env)
        .into_iter()
        .map(PathBuf::from)
        .find(|path| path.is_file())
}

/// Git for Windows가 설치되어 있으면 true(FR-START-011).
pub fn git_bash_available() -> bool {
    git_bash_path().is_some()
}

// ---------------------------------------------------------------- 에이전트 감지

/// Windows의 감지 대상. 환경은 Windows 자체와 WSL 배포판들이다.
pub struct AgentHost {
    env: ShellEnv,
    home: PathBuf,
    app_data: Option<PathBuf>,
    local_app_data: Option<PathBuf>,
    /// Codex 데스크톱 앱의 설치 폴더를 조회하는 함수. 앱이 업데이트되면 폴더가 바뀌므로 감지할 때마다 부른다.
    codex_app_dirs: fn() -> Vec<PathBuf>,
}

impl AgentHost {
    /// Windows 자체는 고른 셸의 환경(`env`)으로 확인한다. WSL은 배포판의 로그인 셸로 확인한다.
    pub fn new(env: ShellEnv) -> Self {
        let dir = |name: &str| std::env::var_os(name).map(PathBuf::from);
        Self {
            env,
            home: dir("USERPROFILE").unwrap_or_default(),
            app_data: dir("APPDATA"),
            local_app_data: dir("LOCALAPPDATA"),
            codex_app_dirs,
        }
    }
}

impl AgentHost {
    /// 데스크톱 앱에 든 실행 파일의 후보(FR-AGENT-019).
    async fn desktop_files(&self) -> DesktopFiles {
        let claude = newest_desktop_claude(desktop_claude_files(
            self.app_data.as_deref(),
            self.local_app_data.as_deref(),
        ));
        let lookup = tokio::task::spawn_blocking(self.codex_app_dirs);
        let codex_dirs = tokio::time::timeout(CODEX_APP_LIMIT, lookup)
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default();
        DesktopFiles::from([
            (AgentKind::Claude, claude.into_iter().collect()),
            (AgentKind::Codex, windows_codex_app_files(&codex_dirs)),
        ])
    }
}

impl Host for AgentHost {
    async fn targets(&self) -> Vec<Target> {
        let windows = Target {
            environment: Environment::Windows,
            running: true,
        };
        let Some(distros) = wsl_list(&["-l", "-q"]).await else {
            return vec![windows];
        };
        // 실행 중인 목록을 읽지 못하면 모두 멈춘 것으로 본다. 앱 시작 감지가 배포판을 켜지 않게 하기 위해서다
        let running = wsl_list(&["-l", "--running", "-q"])
            .await
            .unwrap_or_default();
        std::iter::once(windows)
            .chain(distros.into_iter().map(|distro| Target {
                running: running.contains(&distro),
                environment: Environment::Wsl { distro },
            }))
            .collect()
    }

    async fn probe(&self, environment: &Environment) -> EnvProbe {
        match environment {
            Environment::Windows => Ok(probe_native(
                HostOs::Windows,
                &self.env,
                &self.home,
                self.app_data.as_deref(),
                self.local_app_data.as_deref(),
                self.desktop_files().await,
            )
            .await),
            Environment::Wsl { distro } => probe_wsl(distro).await,
            Environment::Macos => Err(FailureReason::EnvironmentError {
                message: "Windows에서는 확인할 수 없는 환경입니다".to_owned(),
            }),
        }
    }
}

/// Claude 데스크톱 앱이 받아 둔 Claude Code 실행 파일들. 데스크톱 앱만 쓰는 PC에는 `PATH`에 `claude`가 없다.
/// 앱 버전에 따라 `%LOCALAPPDATA%\Claude-Data\<앱>\claude-code\<버전>\<해시>`나
/// `%APPDATA%\Claude\claude-code\<버전>`에 있다.
fn desktop_claude_files(app_data: Option<&Path>, local_app_data: Option<&Path>) -> Vec<PathBuf> {
    let versions: Vec<PathBuf> = local_app_data
        .map(|dir| subdirs(&dir.join("Claude-Data")))
        .unwrap_or_default()
        .into_iter()
        .chain(app_data.map(|dir| dir.join("Claude")))
        .flat_map(|data| subdirs(&data.join("claude-code")))
        .collect();
    versions
        .into_iter()
        .flat_map(|version| {
            let hashes = subdirs(&version);
            std::iter::once(version).chain(hashes)
        })
        .map(|dir| dir.join("claude.exe"))
        .filter(|file| file.is_file())
        .collect()
}

/// Store로 설치한 Codex 데스크톱 앱의 설치 폴더들. 앱이 없거나 조회하지 못하면 비어 있다.
/// 폴더 이름에 앱 버전이 들어 있고 `WindowsApps` 폴더는 목록을 볼 수 없어 Windows의 패키지 조회 API로 찾는다.
fn codex_app_dirs() -> Vec<PathBuf> {
    package_full_names(CODEX_APP_FAMILY)
        .iter()
        .filter_map(package_dir)
        .collect()
}

/// 지금 사용자에게 설치된 패키지 중 패밀리 이름이 `family`인 것의 전체 이름.
fn package_full_names(family: &str) -> Vec<HSTRING> {
    let family = HSTRING::from(family);
    let (mut count, mut length) = (0, 0);
    // SAFETY: 버퍼를 넘기지 않으면 필요한 개수와 길이만 count와 length에 쓴다
    let sized = unsafe { GetPackagesByPackageFamily(&family, &mut count, None, &mut length, None) };
    if sized != ERROR_INSUFFICIENT_BUFFER {
        return Vec::new();
    }
    let mut names = vec![PWSTR::null(); count as usize];
    let mut buffer = vec![0u16; length as usize];
    // SAFETY: names와 buffer는 바로 위에서 받은 개수와 길이만큼 잡았다
    let read = unsafe {
        GetPackagesByPackageFamily(
            &family,
            &mut count,
            Some(names.as_mut_ptr()),
            &mut length,
            Some(PWSTR(buffer.as_mut_ptr())),
        )
    };
    if read != ERROR_SUCCESS {
        return Vec::new();
    }
    // 이름들은 buffer에 널 문자로 구분되어 들어 있다
    buffer
        .split(|unit| *unit == 0)
        .filter(|name| !name.is_empty())
        .map(HSTRING::from_wide)
        .collect()
}

/// 패키지의 설치 폴더.
fn package_dir(full_name: &HSTRING) -> Option<PathBuf> {
    let mut length = 0;
    // SAFETY: 버퍼를 넘기지 않으면 필요한 길이만 length에 쓴다
    let sized = unsafe { GetPackagePathByFullName(full_name, &mut length, None) };
    if sized != ERROR_INSUFFICIENT_BUFFER {
        return None;
    }
    let mut buffer = vec![0u16; length as usize];
    // SAFETY: buffer는 바로 위에서 받은 길이만큼 잡았다
    let read = unsafe {
        GetPackagePathByFullName(full_name, &mut length, Some(PWSTR(buffer.as_mut_ptr())))
    };
    let path = buffer.split(|unit| *unit == 0).next()?;
    (read == ERROR_SUCCESS).then(|| PathBuf::from(OsString::from_wide(path)))
}

fn wsl_command() -> Command {
    let mut command = Command::new("wsl.exe");
    // wsl.exe 자신의 출력을 UTF-16 대신 UTF-8로 받는다
    command.env("WSL_UTF8", "1");
    command
}

/// `wsl.exe -l ...`의 배포판 이름 목록. WSL이 없거나 실패하면 `None`이다.
async fn wsl_list(args: &[&str]) -> Option<Vec<String>> {
    let mut command = wsl_command();
    command.args(args);
    let output = process::run(command, WSL_LIST_LIMIT).await?;
    output
        .status
        .success()
        .then(|| parse_distro_list(&output.stdout))
}

/// 배포판 사용자의 로그인 셸로 `inner`를 실행하는 명령(FR-AGENT-013). 셸 설정 파일이 찍은 출력은
/// `FENCE_MARKER` 줄 앞에 남으므로 출력은 `after_fence`로 읽는다.
fn wsl_login(distro: &str, inner: &str) -> Command {
    let mut command = wsl_command();
    command.args([
        "-d",
        distro,
        "--cd",
        "~",
        "-e",
        "sh",
        "-c",
        &login_shell_script(inner, FENCE_MARKER),
    ]);
    command
}

/// 성공한 출력에서 경계 마커 뒤의 stdout.
fn fenced_stdout(output: &std::process::Output) -> Option<String> {
    let stdout = process::stdout_text(output)?;
    after_fence(&stdout, FENCE_MARKER).map(str::to_owned)
}

/// 배포판 안에서 프로브 스크립트를 한 번 실행한다. 멈춘 배포판이면 이 실행이 배포판을 켠다.
async fn probe_wsl(distro: &str) -> EnvProbe {
    // zsh는 따옴표 없는 `$PATH`를 나누지 않으므로, 로그인 셸에서는 환경만 받고 스크립트는 sh로 돌린다
    let inner = format!("exec sh -c {}", shell_quote(&probe_script()));
    let command = wsl_login(distro, &inner);
    // 감지 전체의 시간 초과는 detect가 Timeout으로 처리하므로, 여기서 None은 대개 wsl.exe를 띄우지 못한 경우다
    let output = process::run(command, DETECTION_LIMIT)
        .await
        .ok_or_else(|| FailureReason::EnvironmentError {
            message: format!("WSL 배포판 {distro}을 실행하지 못했습니다"),
        })?;
    fenced_stdout(&output)
        .map(|stdout| parse_probe_output(&stdout, PROBE_MARKER))
        .ok_or_else(|| FailureReason::EnvironmentError {
            message: format!("WSL 배포판 {distro}에서 명령을 실행하지 못했습니다"),
        })
}

/// 배포판 안에서 실행 파일을 찾고 버전을 찍는 한 줄짜리 `sh` 스크립트.
///
/// - 로그인 셸이 `sh`라 `.bashrc`를 읽지 않는 배포판을 위해 흔한 설치 폴더를 `PATH` 앞에 붙인다.
/// - `/mnt/<드라이브>` 아래는 Windows 쪽 실행 파일이라 건너뛴다.
/// - 찾은 순서대로 한 줄씩 찍고, 버전을 읽은 파일이 나오면 그 에이전트는 멈춘다. 링크를 따라가 같은 파일이면 한 번만 확인한다.
/// - Windows 명령줄 인자로 넘기므로 줄바꿈 없이 `;`로 잇는다.
fn probe_script() -> String {
    let commands = crate::agent::domain::model::AgentKind::ALL
        .map(|agent| agent.command())
        .join(" ");
    [
        "for d in \"$HOME/.local/bin\" \"$HOME/.npm-global/bin\" \"$HOME/.bun/bin\" \"$HOME/.volta/bin\" \"$HOME\"/.nvm/versions/node/*/bin; do [ -d \"$d\" ] && PATH=\"$d:$PATH\"; done",
        &format!("for c in {commands}; do seen=:; IFS=:; for d in $PATH; do unset IFS; case \"$d\" in /mnt/[a-z]|/mnt/[a-z]/*) continue;; esac; p=\"$d/$c\""),
        "[ -f \"$p\" ] && [ -x \"$p\" ] || continue",
        "r=$(readlink -f \"$p\") || r=\"$p\"",
        "case \"$seen\" in *\":$r:\"*) continue;; esac",
        "seen=\"$seen$r:\"",
        "v=$(timeout 3 \"$p\" --version 2>/dev/null </dev/null | head -n 1)",
        &format!("printf '%s\\t%s\\t%s\\t%s\\n' '{PROBE_MARKER}' \"$c\" \"$p\" \"$v\""),
        // `parse_version`처럼 공백으로 나눈 토큰이 버전으로 시작할 때만 멈춘다
        "case \" $v\" in *\" \"[0-9]*.[0-9]*.[0-9]*|*\" v\"[0-9]*.[0-9]*.[0-9]*) break;; esac; done; unset IFS; done",
    ]
    .join("; ")
}

// ---------------------------------------------------------------- 훅 설치

use super::fs::{blocking, read_file, write_file, NativeFs};
use crate::agent::domain::model::{AgentEntry, AgentKind};
use crate::hook::domain::model::{InstallFailure, InstallTarget};
use crate::hook::fs::ConfigFs;
use crate::shell::env::config_dir;
use std::io;
use std::path::Path;

/// 배포판 안의 명령(`wslpath`, `chmod`, 설정 파일 확인)에 주는 시간.
const WSL_COMMAND_LIMIT: Duration = Duration::from_secs(5);
/// 배포판 로그인 셸로 설정 폴더를 읽는 데 주는 시간. 대화형 셸 설정 파일(nvm 등)과 배포판이 뜨는 시간을 더해 둔다.
const WSL_LOGIN_LIMIT: Duration = Duration::from_secs(10);

/// Windows의 설정 파일 접근. Windows 자체는 그대로, WSL 배포판은 `\\wsl$` 경로로 읽고 쓴다.
pub enum HookFs {
    Native(NativeFs),
    Wsl(WslFs),
}

impl ConfigFs for HookFs {
    async fn read(&self, path: &str) -> io::Result<Option<String>> {
        match self {
            HookFs::Native(fs) => fs.read(path).await,
            HookFs::Wsl(fs) => fs.read(path).await,
        }
    }

    async fn write(&self, path: &str, contents: &str, mode: u32) -> io::Result<()> {
        match self {
            HookFs::Native(fs) => fs.write(path, contents, mode).await,
            HookFs::Wsl(fs) => fs.write(path, contents, mode).await,
        }
    }
}

/// WSL 배포판 하나의 파일. 경로는 배포판 안의 POSIX 경로다.
pub struct WslFs {
    distro: String,
}

impl WslFs {
    fn host_path(&self, path: &str) -> PathBuf {
        PathBuf::from(format!(
            r"\\wsl$\{}{}",
            self.distro,
            path.replace('/', "\\")
        ))
    }

    /// 링크를 따라간 실제 파일을 배포판 안에서 찾는다. 확인하지 못하면 파일이 없다고 보지 않고 에러를 낸다.
    async fn locate(&self, path: &str) -> io::Result<ConfigPath> {
        let mut command = wsl_command();
        command.args([
            "-d",
            &self.distro,
            "-e",
            "sh",
            "-c",
            CONFIG_PATH_SCRIPT,
            "sh",
            path,
        ]);
        process::run(command, WSL_COMMAND_LIMIT)
            .await
            .as_ref()
            .and_then(process::stdout_text)
            .and_then(|stdout| parse_config_path(&stdout))
            .ok_or_else(|| io::Error::other("배포판에서 파일을 확인하지 못했습니다"))
    }
}

/// Windows 쪽에서는 배포판 안의 심볼릭 링크를 따라가지 못해, 링크를 그대로 열면 파일이 없다고 나온다.
/// 그래서 읽을 때와 쓸 때 모두 `locate`로 찾은 실제 파일을 연다.
impl ConfigFs for WslFs {
    async fn read(&self, path: &str) -> io::Result<Option<String>> {
        match self.locate(path).await? {
            ConfigPath::New { .. } => Ok(None),
            ConfigPath::Existing { path, .. } => {
                let host = self.host_path(&path);
                // 배포판에는 있는데 Windows에서 열리지 않는 파일을 없는 파일로 보면 사용자 설정을 덮어쓴다
                blocking(move || read_file(&host))
                    .await?
                    .map(Some)
                    .ok_or_else(|| {
                        io::Error::other(format!("Windows에서 {path}을 열지 못했습니다"))
                    })
            }
        }
    }

    /// Windows 쪽에서는 POSIX 권한을 줄 수 없어 쓴 뒤 배포판 안에서 `chmod`로 맞춘다.
    /// 기존 파일은 원래 권한을, 새 파일은 `mode`를 준다.
    async fn write(&self, path: &str, contents: &str, mode: u32) -> io::Result<()> {
        let (resolved, posix_mode) = match self.locate(path).await? {
            ConfigPath::Existing { path, mode } => (path, mode),
            ConfigPath::New { path } => (path, format!("{mode:o}")),
        };
        let host = self.host_path(&resolved);
        let contents = contents.to_owned();
        blocking(move || write_file(&host, &contents, mode)).await?;
        let mut command = wsl_command();
        command.args(["-d", &self.distro, "-e", "chmod", &posix_mode, &resolved]);
        match process::run(command, WSL_COMMAND_LIMIT).await {
            Some(output) if output.status.success() => Ok(()),
            _ => Err(io::Error::other(format!(
                "{resolved}의 권한을 맞추지 못했습니다"
            ))),
        }
    }
}

/// 앱 파일(엔드포인트, 훅 스크립트)을 두는 폴더. `%USERPROFILE%\.namaste-world`
pub fn app_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").map(|home| PathBuf::from(home).join(".namaste-world"))
}

/// 감지 항목의 설치 대상. WSL 배포판이면 그 배포판의 홈과 설정 폴더, 배포판에서 읽을 엔드포인트 경로를 알아낸다.
/// 설정 폴더는 그 환경에서 CLI를 실행하는 환경의 `CLAUDE_CONFIG_DIR`, `CODEX_HOME`을 따른다(FR-HOOK-002).
/// WSL은 배포판의 로그인 셸에서, Windows 자체는 고른 셸의 환경(`env`)에서 읽는다.
pub async fn hook_target(
    entry: &AgentEntry,
    version: &str,
    app_dir: &Path,
    env: &ShellEnv,
) -> Result<(InstallTarget, HookFs), InstallFailure> {
    let endpoint = app_dir.join("endpoint").to_string_lossy().into_owned();
    let target =
        |home: String, env: &ShellEnv, separator: char, endpoint_path: String| InstallTarget {
            agent: entry.agent,
            environment: entry.environment.clone(),
            version: version.to_owned(),
            claude_dir: config_dir(env, AgentKind::Claude, &home, separator),
            codex_dir: config_dir(env, AgentKind::Codex, &home, separator),
            home,
            endpoint_path,
        };
    match &entry.environment {
        Environment::Wsl { distro } => {
            let (home, wsl_env) = wsl_config_env(distro).await?;
            let endpoint_path = wsl_output(distro, &["wslpath", "-u", &endpoint]).await?;
            Ok((
                target(home, &wsl_env, '/', endpoint_path),
                HookFs::Wsl(WslFs {
                    distro: distro.clone(),
                }),
            ))
        }
        Environment::Windows | Environment::Macos => {
            let home = app_dir.parent().ok_or_else(|| InstallFailure::Io {
                message: "홈 폴더를 찾지 못했습니다".to_owned(),
            })?;
            Ok((
                target(home.to_string_lossy().into_owned(), env, '\\', endpoint),
                HookFs::Native(NativeFs),
            ))
        }
    }
}

/// 배포판 로그인 셸의 `HOME`과, 설정 폴더 변수만 담은 환경.
async fn wsl_config_env(distro: &str) -> Result<(String, ShellEnv), InstallFailure> {
    let command = wsl_login(
        distro,
        "printf '%s\\0' \"$HOME\" \"${CLAUDE_CONFIG_DIR-}\" \"${CODEX_HOME-}\"",
    );
    let failed = || InstallFailure::Io {
        message: format!("WSL 배포판 {distro}의 설정 폴더를 읽지 못했습니다"),
    };
    let output = process::run(command, WSL_LOGIN_LIMIT)
        .await
        .ok_or_else(failed)?;
    let stdout = fenced_stdout(&output).ok_or_else(failed)?;
    // 값에 줄바꿈이 있어도 밀리지 않게 NUL로 나눈다
    let mut lines = stdout.split('\0');
    let home = lines
        .next()
        .filter(|home| !home.is_empty())
        .ok_or_else(failed)?
        .to_owned();
    let vars = ["CLAUDE_CONFIG_DIR", "CODEX_HOME"]
        .into_iter()
        .zip(lines)
        .map(|(name, value)| (name.to_owned(), value.to_owned()))
        .collect();
    Ok((home, ShellEnv::new(vars)))
}

/// 배포판 안에서 명령을 실행하고 stdout 첫 줄을 돌려준다.
async fn wsl_output(distro: &str, args: &[&str]) -> Result<String, InstallFailure> {
    let mut command = wsl_command();
    command.args(["-d", distro, "-e"]).args(args);
    process::run(command, WSL_COMMAND_LIMIT)
        .await
        .as_ref()
        .and_then(process::stdout_text)
        .and_then(|text| text.lines().next().map(str::to_owned))
        .filter(|line| !line.is_empty())
        .ok_or_else(|| InstallFailure::Io {
            message: format!("WSL 배포판 {distro}에서 {}을 실행하지 못했습니다", args[0]),
        })
}

// ---------------------------------------------------------------- 모델 목록 조회

use crate::model::host::{ModelHost, CLAUDE_INIT_ARGS, CLAUDE_INIT_SETTINGS, CODEX_MODELS_ARGS};
use crate::model::query::MODEL_QUERY_LIMIT;

/// Windows의 모델 목록 조회와 로그인 확인. Windows 자체는 감지한 실행 파일을 고른 셸의 환경으로,
/// WSL 배포판은 그 배포판의 로그인 셸로 실행한다(FR-AGENT-013, FR-AGENT-014, FR-AGENT-015).
/// 환경은 `Command::envs`로만 넘긴다.
pub struct AgentCli {
    env: ShellEnv,
    home: PathBuf,
}

impl AgentCli {
    pub fn new(env: ShellEnv) -> Self {
        Self {
            env,
            home: std::env::var_os("USERPROFILE")
                .map(PathBuf::from)
                .unwrap_or_default(),
        }
    }

    /// Windows 자체에서 `path`를 실행하는 명령.
    fn native(&self, path: impl AsRef<std::ffi::OsStr>) -> Command {
        let mut command = Command::new(path);
        command
            .env_clear()
            .envs(self.env.vars())
            .current_dir(&self.home);
        command
    }

    /// 배포판 안에서 로그인 셸로 `path args...`를 실행하는 명령. 감지 프로브처럼 흔한 설치 폴더를 `PATH` 앞에 붙여 `node`를 찾게 한다.
    fn wsl_exec(distro: &str, path: &str, args: &[&str]) -> Command {
        Self::wsl_exec_within(distro, path, args, 6)
    }

    /// `wsl_exec`와 같지만 배포판 안의 상한을 `seconds`초로 건다.
    fn wsl_exec_within(distro: &str, path: &str, args: &[&str], seconds: u64) -> Command {
        let argv = std::iter::once(path)
            .chain(args.iter().copied())
            .map(shell_quote)
            .collect::<Vec<_>>()
            .join(" ");
        // wsl.exe를 죽여도 배포판 안의 프로세스는 남을 수 있어 coreutils timeout으로 한 번 더 상한을 건다
        let inner = format!(
            "for d in \"$HOME/.local/bin\" \"$HOME/.npm-global/bin\" \"$HOME/.bun/bin\" \"$HOME/.volta/bin\" \"$HOME\"/.nvm/versions/node/*/bin; do [ -d \"$d\" ] && PATH=\"$d:$PATH\"; done; if command -v timeout >/dev/null 2>&1; then exec timeout -s KILL {seconds} {argv}; fi; exec {argv}"
        );
        wsl_login(distro, &inner)
    }
}

impl ModelHost for AgentCli {
    async fn claude_init<T: Send>(
        &self,
        environment: &Environment,
        path: &str,
        request: &str,
        accept: impl Fn(&str) -> Option<T> + Send + Sync,
    ) -> Option<T> {
        let command = match environment {
            Environment::Wsl { distro } => {
                let args: Vec<&str> = CLAUDE_INIT_ARGS
                    .iter()
                    .copied()
                    .chain([CLAUDE_INIT_SETTINGS])
                    .collect();
                Self::wsl_exec(distro, path, &args)
            }
            Environment::Windows | Environment::Macos => {
                // npm이 만든 claude.cmd는 배치 파일이라 따옴표와 중괄호가 든 인자를 넘기면 실행이 거부된다.
                // 그래서 설정은 조회마다 이름이 다른 임시 파일로 쓰고 그 경로를 넘긴다. 겹친 조회가 서로의 파일을 덮지 않게 한다
                static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
                let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let settings = std::env::temp_dir().join(format!(
                    "namaste-world-claude-settings-{}-{n}.json",
                    std::process::id()
                ));
                tokio::fs::write(&settings, CLAUDE_INIT_SETTINGS)
                    .await
                    .ok()?;
                let mut command = self.native(path);
                command.args(CLAUDE_INIT_ARGS).arg(&settings);
                let models = process::request_line(command, request, accept).await;
                let _ = tokio::fs::remove_file(&settings).await;
                return models;
            }
        };
        process::request_line(command, request, accept).await
    }

    async fn codex_models(&self, environment: &Environment, path: &str) -> Option<String> {
        match environment {
            Environment::Wsl { distro } => {
                let command = Self::wsl_exec(distro, path, &CODEX_MODELS_ARGS);
                let output = process::run_tree(command, MODEL_QUERY_LIMIT).await?;
                fenced_stdout(&output)
            }
            Environment::Windows | Environment::Macos => {
                let mut command = self.native(path);
                command.args(CODEX_MODELS_ARGS);
                let output = process::run_tree(command, MODEL_QUERY_LIMIT).await?;
                process::stdout_text(&output)
            }
        }
    }

    async fn codex_config(&self, environment: &Environment) -> Option<String> {
        match environment {
            Environment::Wsl { distro } => {
                // FR-HOOK-002의 설정 폴더 규칙과 같다. 비어 있는 CODEX_HOME은 없는 것으로 본다
                let command = wsl_login(distro, "cat \"${CODEX_HOME:-$HOME/.codex}/config.toml\"");
                let output = process::run(command, WSL_COMMAND_LIMIT).await?;
                fenced_stdout(&output)
            }
            Environment::Windows | Environment::Macos => {
                let home = self.home.to_string_lossy();
                let dir = config_dir(&self.env, AgentKind::Codex, &home, '\\');
                tokio::fs::read_to_string(Path::new(&dir).join("config.toml"))
                    .await
                    .ok()
            }
        }
    }
}

// ---------------------------------------------------------------- 로그인 상태 확인

use crate::login::check::LOGIN_CHECK_LIMIT;
use crate::login::host::{CliOutput, LoginHost};

impl LoginHost for AgentCli {
    async fn run(&self, environment: &Environment, path: &str, args: &[&str]) -> Option<CliOutput> {
        match environment {
            Environment::Wsl { distro } => {
                let command = Self::wsl_exec(distro, path, args);
                let output = process::run_tree_capture(command, LOGIN_CHECK_LIMIT).await?;
                // 경계 마커가 없으면 셸이 CLI까지 가지 못한 것이라 띄우지 못한 것으로 본다
                let CliOutput { stdout, stderr } = process::cli_output(&output);
                Some(CliOutput {
                    stdout: after_fence(&stdout, FENCE_MARKER)?.to_owned(),
                    stderr: after_fence(&stderr, FENCE_MARKER)?.to_owned(),
                })
            }
            Environment::Windows | Environment::Macos => {
                let mut command = self.native(path);
                command.args(args);
                let output = process::run_tree_capture(command, LOGIN_CHECK_LIMIT).await?;
                Some(process::cli_output(&output))
            }
        }
    }
}

// ---------------------------------------------------------------- 하루 정리 요약

use crate::recap::host::{recap_args, RecapHost};
use crate::recap::summarize::RECAP_PROCESS_LIMIT;

impl RecapHost for AgentCli {
    async fn read_transcript(&self, path: &str) -> Option<String> {
        // WSL 배포판 안의 경로(`/home/...`)는 Windows에서 바로 열 수 없다
        if path.starts_with('/') {
            return None;
        }
        tokio::fs::read_to_string(path).await.ok()
    }

    async fn summarize(
        &self,
        agent: AgentKind,
        environment: &Environment,
        path: &str,
        model: &str,
        prompt: &str,
    ) -> Option<CliOutput> {
        match environment {
            Environment::Wsl { distro } => {
                let args = recap_args(agent, model, CLAUDE_INIT_SETTINGS, true);
                let args: Vec<&str> = args.iter().map(String::as_str).collect();
                let command =
                    Self::wsl_exec_within(distro, path, &args, RECAP_PROCESS_LIMIT.as_secs());
                let output = process::run_tree_input(command, prompt, RECAP_PROCESS_LIMIT).await?;
                // 경계 마커가 없으면 셸이 CLI까지 가지 못한 것이라 띄우지 못한 것으로 본다
                let CliOutput { stdout, stderr } = process::cli_output(&output);
                Some(CliOutput {
                    stdout: after_fence(&stdout, FENCE_MARKER)?.to_owned(),
                    stderr: after_fence(&stderr, FENCE_MARKER)?.to_owned(),
                })
            }
            Environment::Windows | Environment::Macos => {
                // 배치 파일 래퍼는 따옴표와 중괄호가 든 인자를 거부하므로 설정은 임시 파일로 넘긴다(모델 목록 조회와 같음)
                static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
                let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let settings = std::env::temp_dir().join(format!(
                    "namaste-world-recap-settings-{}-{n}.json",
                    std::process::id()
                ));
                tokio::fs::write(&settings, CLAUDE_INIT_SETTINGS)
                    .await
                    .ok()?;
                let batch = Path::new(path)
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| {
                        ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat")
                    });
                let mut command = self.native(path);
                command.args(recap_args(
                    agent,
                    model,
                    &settings.to_string_lossy(),
                    !batch,
                ));
                let output = process::run_tree_input(command, prompt, RECAP_PROCESS_LIMIT).await;
                let _ = tokio::fs::remove_file(&settings).await;
                Some(process::cli_output(&output?))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::domain::model::InstallSource;
    use crate::hook::domain::endpoint::endpoint_file;
    use crate::hook::domain::model::ShellFamily;
    use crate::hook::install::install;
    use crate::hook::server;
    use serde_json::Value;
    use std::process::{Output, Stdio};
    use std::sync::Mutex;
    use std::time::Instant;
    use tokio::io::AsyncWriteExt;

    const TOKEN: &str = "0123456789abcdef";

    /// 설정에 등록된 Claude Code `Stop` 훅을 Claude Code처럼 셸 없이 `command`와 `args`로 실행한다.
    async fn run_stop_hook(settings: &Path) -> Output {
        let settings: Value =
            serde_json::from_str(&std::fs::read_to_string(settings).unwrap()).unwrap();
        let handler = &settings["hooks"]["Stop"][0]["hooks"][0];
        let mut child = Command::new(handler["command"].as_str().unwrap())
            .args(
                handler["args"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|arg| arg.as_str().unwrap()),
            )
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut stdin = child.stdin.take().unwrap();
        stdin
            .write_all(br#"{"hook_event_name":"Stop","session_id":"s-win"}"#)
            .await
            .unwrap();
        drop(stdin);
        child.wait_with_output().await.unwrap()
    }

    fn assert_silent_success(output: &Output, name: &str) {
        assert!(output.status.success(), "{name}: {output:?}");
        assert!(output.stdout.is_empty(), "{name}: {output:?}");
        assert!(output.stderr.is_empty(), "{name}: {output:?}");
    }

    #[tokio::test]
    async fn fr_hook_011_installed_claude_hook_reaches_server_from_any_user_folder() {
        let (listener, port) = server::bind().await.unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        tokio::spawn(server::serve(listener, TOKEN.to_owned(), move |event| {
            let _ = tx.send(event);
        }));
        let root = std::env::temp_dir().join(format!("namaste-hook-test-{}", std::process::id()));

        for name in ["plain", "홍 길동", "kim(dev)", "a&b", "a b&(c)", "a^b"] {
            let home = root.join(name);
            let app = home.join(".namaste-world");
            std::fs::create_dir_all(&app).unwrap();
            std::fs::write(app.join("endpoint"), endpoint_file(port, TOKEN)).unwrap();
            let home = home.to_string_lossy().into_owned();
            let target = InstallTarget {
                agent: AgentKind::Claude,
                environment: Environment::Windows,
                version: "2.1.355".to_owned(),
                claude_dir: format!(r"{home}\.claude"),
                codex_dir: format!(r"{home}\.codex"),
                endpoint_path: format!(r"{home}\.namaste-world\endpoint"),
                home,
            };
            install(&NativeFs, &target, ShellFamily::Windows).await;
            let settings = Path::new(&target.claude_dir).join("settings.json");

            assert_silent_success(&run_stop_hook(&settings).await, name);
            let event = rx
                .try_recv()
                .unwrap_or_else(|_| panic!("{name}: 이벤트가 오지 않음"));
            assert_eq!(event.session_id.as_deref(), Some("s-win"), "{name}");

            // 스크립트가 지워져도 조용히 성공으로 끝난다(FR-HOOK-005)
            std::fs::remove_file(app.join("hooks").join("namaste-hook.cmd")).unwrap();
            assert_silent_success(&run_stop_hook(&settings).await, name);
            assert!(rx.try_recv().is_err(), "{name}");
        }
        std::fs::remove_dir_all(&root).unwrap();
    }

    /// 위치를 찾는지만 보므로 `claude.exe`는 빈 파일로 둔다.
    #[tokio::test]
    async fn fr_agent_001_finds_claude_downloaded_by_desktop_app() {
        let root =
            std::env::temp_dir().join(format!("namaste-desktop-test-{}", std::process::id()));
        let local = root.join("Local");
        let roaming = root.join("Roaming");
        let old = roaming.join("Claude").join("claude-code").join("2.1.99");
        let new = local
            .join("Claude-Data")
            .join("claude_abc")
            .join("claude-code")
            .join("2.1.355")
            .join("3a052a0fad0a");
        let in_path = root.join("bin");
        for dir in [&old, &new, &in_path] {
            std::fs::create_dir_all(dir).unwrap();
        }
        for dir in [&old, &new] {
            std::fs::write(dir.join("claude.exe"), "").unwrap();
        }
        let path_env = in_path.to_string_lossy().into_owned();
        let host = AgentHost {
            env: ShellEnv::new([("Path".to_owned(), path_env)].into()),
            home: root.join("home"),
            app_data: Some(roaming),
            local_app_data: Some(local),
            codex_app_dirs: Vec::new,
        };
        let expect_claude = |found: &EnvProbe, path: PathBuf| {
            let found = found.as_ref().unwrap();
            assert_eq!(
                found
                    .get(&AgentKind::Claude)
                    .map(|claude| claude.path.as_str()),
                Some(path.to_string_lossy().as_ref())
            );
            assert!(!found.contains_key(&AgentKind::Codex));
        };

        let found = host.probe(&Environment::Windows).await;
        expect_claude(&found, new.join("claude.exe"));

        // 터미널에서 쓰려고 설치한 것이 있으면 그것을 쓴다
        std::fs::write(
            in_path.join("claude.cmd"),
            "@echo 2.1.300 (Claude Code)\r\n",
        )
        .unwrap();
        let found = host.probe(&Environment::Windows).await;
        expect_claude(&found, in_path.join("claude.cmd"));
        std::fs::remove_dir_all(&root).unwrap();
    }

    /// `root` 아래에 데스크톱 앱이 받아 둔 Claude Code만 있는 PC. Codex 앱 폴더는 `codex_app_dirs`가 준다.
    /// Claude Code의 경로도 함께 준다.
    fn desktop_only_host(root: &Path, codex_app_dirs: fn() -> Vec<PathBuf>) -> (AgentHost, String) {
        let roaming = root.join("Roaming");
        let claude = roaming
            .join("Claude")
            .join("claude-code")
            .join("2.1.355")
            .join("claude.exe");
        std::fs::create_dir_all(claude.parent().unwrap()).unwrap();
        std::fs::write(&claude, "").unwrap();
        let host = AgentHost {
            env: ShellEnv::new([("Path".to_owned(), String::new())].into()),
            home: root.join("home"),
            app_data: Some(roaming),
            local_app_data: Some(root.join("Local")),
            codex_app_dirs,
        };
        (host, claude.to_string_lossy().into_owned())
    }

    /// 설치 폴더 안에 빈 `codex.exe`를 만들고 그 경로를 준다. 위치를 찾는지만 보므로 실행되지 않아도 된다.
    fn codex_in_package(package: &Path) -> String {
        let codex = package.join("app").join("resources").join("codex.exe");
        std::fs::create_dir_all(codex.parent().unwrap()).unwrap();
        std::fs::write(&codex, "").unwrap();
        codex.to_string_lossy().into_owned()
    }

    /// Windows 환경에서 찾은 `agent`의 경로와 출처.
    async fn probed(host: &AgentHost, agent: AgentKind) -> Option<(String, InstallSource)> {
        host.probe(&Environment::Windows)
            .await
            .unwrap()
            .remove(&agent)
            .map(|found| (found.path, found.source))
    }

    #[tokio::test]
    async fn fr_agent_019_codex_app_folder_is_looked_up_on_every_detection() {
        static PACKAGES: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
        let root = std::env::temp_dir().join(format!("namaste-codex-test-{}", std::process::id()));
        let (host, claude) = desktop_only_host(&root, || PACKAGES.lock().unwrap().clone());

        let old = root.join("OpenAI.Codex_1");
        let old_codex = codex_in_package(&old);
        *PACKAGES.lock().unwrap() = vec![old.clone()];
        assert_eq!(
            probed(&host, AgentKind::Codex).await,
            Some((old_codex, InstallSource::DesktopApp))
        );

        // 앱이 업데이트되면 설치 폴더가 바뀐다
        std::fs::remove_dir_all(&old).unwrap();
        let new = root.join("OpenAI.Codex_2");
        let new_codex = codex_in_package(&new);
        *PACKAGES.lock().unwrap() = vec![new];
        assert_eq!(
            probed(&host, AgentKind::Codex).await,
            Some((new_codex, InstallSource::DesktopApp))
        );

        // 조회하지 못하면 빈 목록이다. Codex만 설치되지 않음이고 Claude Code는 그대로 나온다
        PACKAGES.lock().unwrap().clear();
        assert_eq!(probed(&host, AgentKind::Codex).await, None);
        assert_eq!(
            probed(&host, AgentKind::Claude).await,
            Some((claude, InstallSource::DesktopApp))
        );
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[tokio::test]
    async fn fr_agent_019_slow_codex_app_lookup_does_not_hold_up_claude() {
        const SLOW: Duration = Duration::from_secs(5);
        static DELAY: Mutex<Duration> = Mutex::new(Duration::ZERO);
        fn package() -> PathBuf {
            root().join("OpenAI.Codex_1")
        }
        fn root() -> PathBuf {
            std::env::temp_dir().join(format!("namaste-codex-slow-test-{}", std::process::id()))
        }
        let (host, claude) = desktop_only_host(&root(), || {
            let delay = *DELAY.lock().unwrap();
            std::thread::sleep(delay);
            vec![package()]
        });
        let codex = codex_in_package(&package());
        assert_eq!(
            probed(&host, AgentKind::Codex).await,
            Some((codex, InstallSource::DesktopApp))
        );

        *DELAY.lock().unwrap() = SLOW;
        let started = Instant::now();
        let mut found = host.probe(&Environment::Windows).await.unwrap();

        assert!(started.elapsed() < SLOW);
        assert!(!found.contains_key(&AgentKind::Codex));
        assert_eq!(
            found.remove(&AgentKind::Claude).map(|claude| claude.path),
            Some(claude)
        );
        std::fs::remove_dir_all(root()).unwrap();
    }
}
