use super::process;
use crate::agent::detect::join_all;
use crate::agent::domain::assemble::{executable_names, pick_found, search_dirs};
use crate::agent::domain::model::{AgentKind, Found, HostOs, InstallSource};
use crate::shell::model::ShellEnv;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::process::Command;

/// `--version` 하나에 주는 시간.
const VERSION_LIMIT: Duration = Duration::from_secs(3);

/// 데스크톱 앱에 든 실행 파일의 후보. 없는 에이전트는 맵에 없거나 빈 목록이다.
pub type DesktopFiles = BTreeMap<AgentKind, Vec<PathBuf>>;

/// 앱이 도는 OS(Windows 자체나 macOS)에서 에이전트 실행 파일을 찾고 버전을 읽는다.
/// 찾는 폴더는 `env`의 `PATH`에서 정하고, `--version`도 `env`로 실행한다.
/// 찾은 파일이 여럿이면 모두의 버전을 동시에 읽어 `pick_found`로 고른다.
/// `desktop`의 후보는 찾는 폴더에 그 에이전트가 하나도 없을 때만 확인한다(FR-AGENT-019).
pub async fn probe_native(
    os: HostOs,
    env: &ShellEnv,
    home: &Path,
    app_data: Option<&Path>,
    local_app_data: Option<&Path>,
    desktop: DesktopFiles,
) -> BTreeMap<AgentKind, Found> {
    let dirs = search_dirs(os, path_of(env), home, app_data, local_app_data);
    let probes = AgentKind::ALL
        .into_iter()
        .map(|agent| {
            let terminal = files_in(&dirs, &executable_names(os, agent));
            let (files, source) = if terminal.is_empty() {
                let bundled = desktop.get(&agent).into_iter().flatten();
                (
                    bundled.filter(|path| path.is_file()).cloned().collect(),
                    InstallSource::DesktopApp,
                )
            } else {
                (terminal, InstallSource::Terminal)
            };
            async move {
                let reads = files
                    .into_iter()
                    .map(|path| read_found(path, env, source))
                    .collect();
                pick_found(join_all(reads).await).map(|found| (agent, found))
            }
        })
        .collect();
    join_all(probes).await.into_iter().flatten().collect()
}

/// 디렉터리 순서대로, 그 안에서는 이름 순서대로 있는 파일들.
fn files_in(dirs: &[PathBuf], names: &[String]) -> Vec<PathBuf> {
    dirs.iter()
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .filter(|path| path.is_file())
        .collect()
}

async fn read_found(path: PathBuf, env: &ShellEnv, source: InstallSource) -> Found {
    let version_output = read_version(&path, env).await;
    Found {
        path: path.to_string_lossy().into_owned(),
        version_output,
        source,
    }
}

/// 바로 아래 폴더들. 폴더가 없거나 읽지 못하면 비어 있다.
pub fn subdirs(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect()
}

/// `--version` 출력의 첫 줄. 실패하거나 시간 안에 끝나지 않으면 `None`이다.
async fn read_version(path: &Path, env: &ShellEnv) -> Option<String> {
    let mut command = Command::new(path);
    command.env_clear().envs(env.vars()).arg("--version");
    let output = process::run(command, VERSION_LIMIT).await?;
    process::stdout_text(&output)?
        .lines()
        .next()
        .map(str::to_owned)
}

/// 실행 환경의 `PATH`. Windows는 이름이 `Path`일 수 있어 대소문자를 가리지 않는다.
fn path_of(env: &ShellEnv) -> &str {
    env.vars()
        .find(|(name, _)| name.eq_ignore_ascii_case("PATH"))
        .map_or("", |(_, value)| value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::domain::assemble::entries_for;
    use crate::agent::domain::model::{AgentStatus, Environment, FailureReason};
    use std::fs;
    use std::time::Instant;

    /// 테스트마다 따로 쓰는 임시 폴더. 범위를 벗어나면 지운다.
    struct Sandbox(PathBuf);

    impl Sandbox {
        fn new(name: &str) -> Self {
            let root = std::env::temp_dir()
                .join(format!("namaste-native-test-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).unwrap();
            Self(root)
        }

        /// `<dir>/claude.cmd`를 만들고 그 경로를 준다.
        fn claude(&self, dir: &str, script: Script) -> PathBuf {
            self.executable(AgentKind::Claude, dir, script)
        }

        /// `<dir>/codex.cmd`를 만들고 그 경로를 준다.
        fn codex(&self, dir: &str, script: Script) -> PathBuf {
            self.executable(AgentKind::Codex, dir, script)
        }

        fn executable(&self, agent: AgentKind, dir: &str, script: Script) -> PathBuf {
            let dir = self.0.join(dir);
            fs::create_dir_all(&dir).unwrap();
            let path = dir.join(format!("{}.cmd", agent.command()));
            fs::write(&path, script.text()).unwrap();
            make_executable(&path);
            path
        }

        /// `path_dirs`를 `PATH`로 두고 Windows 규칙으로 찾은 Claude Code의 상태.
        async fn claude_status(
            &self,
            path_dirs: &[&str],
            desktop_claude: Option<PathBuf>,
        ) -> AgentStatus {
            let desktop =
                DesktopFiles::from([(AgentKind::Claude, desktop_claude.into_iter().collect())]);
            self.statuses(path_dirs, desktop).await.0
        }

        /// 데스크톱 앱에 든 Codex의 후보를 `desktop_codex`로 두고 찾은 Codex의 상태.
        async fn codex_status(
            &self,
            path_dirs: &[&str],
            desktop_codex: Vec<PathBuf>,
        ) -> AgentStatus {
            let desktop = DesktopFiles::from([(AgentKind::Codex, desktop_codex)]);
            self.statuses(path_dirs, desktop).await.1
        }

        /// `path_dirs`를 `PATH`로 두고 Windows 규칙으로 찾은 Claude Code와 Codex의 상태.
        async fn statuses(
            &self,
            path_dirs: &[&str],
            desktop: DesktopFiles,
        ) -> (AgentStatus, AgentStatus) {
            let path_env = path_dirs
                .iter()
                .map(|dir| self.0.join(dir).to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join(";");
            let env = ShellEnv::new(BTreeMap::from([("PATH".to_string(), path_env)]));
            let home = self.0.join("home");
            let found = probe_native(HostOs::Windows, &env, &home, None, None, desktop).await;
            let mut entries = entries_for(&Environment::Windows, &Ok(found));
            let codex = entries.remove(1).status;
            (entries.remove(0).status, codex)
        }
    }

    impl Drop for Sandbox {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    enum Script {
        Prints(&'static str),
        Fails,
        Hangs,
    }

    impl Script {
        fn text(&self) -> String {
            match (self, cfg!(windows)) {
                (Script::Prints(text), true) => format!("@echo {text}\r\n"),
                (Script::Prints(text), false) => format!("#!/bin/sh\necho '{text}'\n"),
                (Script::Fails, true) => "@exit /b 1\r\n".to_string(),
                (Script::Fails, false) => "#!/bin/sh\nexit 1\n".to_string(),
                (Script::Hangs, true) => {
                    "@C:\\Windows\\System32\\ping.exe -n 10 127.0.0.1 >nul 2>&1\r\n".to_string()
                }
                (Script::Hangs, false) => "#!/bin/sh\nexec /bin/sleep 10\n".to_string(),
            }
        }
    }

    #[cfg(unix)]
    fn make_executable(path: &Path) {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[cfg(not(unix))]
    fn make_executable(_path: &Path) {}

    fn installed(path: &Path, version: &str, source: InstallSource) -> AgentStatus {
        AgentStatus::Installed {
            path: path.to_string_lossy().into_owned(),
            version: version.to_string(),
            source,
        }
    }

    #[tokio::test]
    async fn fr_agent_001_unreadable_executable_in_front_is_skipped() {
        let sandbox = Sandbox::new("skip");
        sandbox.claude("old", Script::Fails);
        let new = sandbox.claude("new", Script::Prints("2.1.355 (Claude Code)"));

        assert_eq!(
            sandbox.claude_status(&["old", "new"], None).await,
            installed(&new, "2.1.355", InstallSource::Terminal)
        );
    }

    #[tokio::test]
    async fn fr_agent_001_desktop_claude_is_used_only_without_terminal_claude() {
        let sandbox = Sandbox::new("desktop");
        let desktop = sandbox.claude("desktop", Script::Prints("2.1.355 (Claude Code)"));
        let terminal = sandbox.claude("terminal", Script::Prints("2.1.300 (Claude Code)"));
        sandbox.claude("broken", Script::Fails);

        assert_eq!(
            sandbox.claude_status(&[], Some(desktop.clone())).await,
            installed(&desktop, "2.1.355", InstallSource::DesktopApp)
        );
        assert_eq!(
            sandbox
                .claude_status(&["terminal"], Some(desktop.clone()))
                .await,
            installed(&terminal, "2.1.300", InstallSource::Terminal)
        );
        assert_eq!(
            sandbox.claude_status(&["broken"], Some(desktop)).await,
            AgentStatus::Failed {
                reason: FailureReason::VersionUnreadable
            }
        );
    }

    #[tokio::test]
    async fn fr_agent_001_versions_are_read_concurrently() {
        // 하나에 3초까지 걸리므로 차례로 읽으면 멈춘 파일 셋에 9초가 걸린다
        let sandbox = Sandbox::new("concurrent");
        for dir in ["hang1", "hang2", "hang3"] {
            sandbox.claude(dir, Script::Hangs);
        }
        let new = sandbox.claude("new", Script::Prints("2.1.355 (Claude Code)"));

        let started = Instant::now();
        let status = sandbox
            .claude_status(&["hang1", "hang2", "hang3", "new"], None)
            .await;

        assert_eq!(status, installed(&new, "2.1.355", InstallSource::Terminal));
        assert!(started.elapsed() < VERSION_LIMIT * 2);
    }

    #[tokio::test]
    async fn fr_agent_019_desktop_codex_is_used_only_without_terminal_codex() {
        let sandbox = Sandbox::new("codex-desktop");
        let desktop = sandbox.codex("desktop", Script::Prints("codex-cli 0.150.0"));
        let terminal = sandbox.codex("terminal", Script::Prints("codex-cli 0.146.0"));
        sandbox.codex("broken", Script::Fails);

        assert_eq!(
            sandbox.codex_status(&[], vec![desktop.clone()]).await,
            installed(&desktop, "0.150.0", InstallSource::DesktopApp)
        );
        assert_eq!(
            sandbox
                .codex_status(&["terminal"], vec![desktop.clone()])
                .await,
            installed(&terminal, "0.146.0", InstallSource::Terminal)
        );
        assert_eq!(
            sandbox.codex_status(&["broken"], vec![desktop]).await,
            AgentStatus::Failed {
                reason: FailureReason::VersionUnreadable
            }
        );
    }

    #[tokio::test]
    async fn fr_agent_019_unreadable_desktop_codex_is_version_unreadable() {
        let sandbox = Sandbox::new("codex-desktop-broken");
        let desktop = sandbox.codex("desktop", Script::Fails);

        assert_eq!(
            sandbox.codex_status(&[], vec![desktop]).await,
            AgentStatus::Failed {
                reason: FailureReason::VersionUnreadable
            }
        );
    }

    #[tokio::test]
    async fn fr_agent_019_desktop_app_without_executable_is_not_installed() {
        let sandbox = Sandbox::new("desktop-missing");
        let missing = |name: &str| vec![sandbox.0.join("desktop").join(name)];
        let desktop = DesktopFiles::from([
            (AgentKind::Claude, missing("claude.cmd")),
            (AgentKind::Codex, missing("codex.cmd")),
        ]);

        assert_eq!(
            sandbox.statuses(&[], desktop).await,
            (AgentStatus::NotInstalled, AgentStatus::NotInstalled)
        );
    }

    #[tokio::test]
    async fn fr_agent_019_first_readable_of_existing_desktop_candidates_is_used() {
        let sandbox = Sandbox::new("codex-candidates");
        let missing = sandbox.0.join("missing").join("codex.cmd");
        let broken = sandbox.codex("broken", Script::Fails);
        let first = sandbox.codex("first", Script::Prints("codex-cli 0.146.0"));
        let second = sandbox.codex("second", Script::Prints("codex-cli 0.150.0"));

        assert_eq!(
            sandbox
                .codex_status(&[], vec![missing, broken, first.clone(), second])
                .await,
            installed(&first, "0.146.0", InstallSource::DesktopApp)
        );
    }

    #[tokio::test]
    async fn fr_agent_019_each_agent_falls_back_to_desktop_app_on_its_own() {
        let sandbox = Sandbox::new("each-agent");
        let terminal_claude = sandbox.claude("terminal", Script::Prints("2.1.300 (Claude Code)"));
        let desktop_claude = sandbox.claude("desktop", Script::Prints("2.1.355 (Claude Code)"));
        let desktop_codex = sandbox.codex("desktop", Script::Prints("codex-cli 0.150.0"));
        let desktop = DesktopFiles::from([
            (AgentKind::Claude, vec![desktop_claude]),
            (AgentKind::Codex, vec![desktop_codex.clone()]),
        ]);

        assert_eq!(
            sandbox.statuses(&["terminal"], desktop).await,
            (
                installed(&terminal_claude, "2.1.300", InstallSource::Terminal),
                installed(&desktop_codex, "0.150.0", InstallSource::DesktopApp),
            )
        );
    }
}
