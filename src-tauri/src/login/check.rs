use super::domain::model::{LoginFailure, LoginStatus};
use super::domain::parse::{claude_status, codex_status};
use super::host::{LoginHost, CLAUDE_STATUS_ARGS, CODEX_STATUS_ARGS};
use crate::agent::domain::assemble::installed_path;
use crate::agent::domain::model::{AgentKind, Detection, Environment};
use std::time::Duration;

/// 로그인 상태 확인 한 번의 상한. SC-AGENT-002
pub const LOGIN_CHECK_LIMIT: Duration = Duration::from_secs(5);

/// 한 항목의 로그인 상태. `limit` 안에 끝나지 않으면 시간 초과, 띄우지 못하면 실행 실패,
/// 출력을 해석하지 못하면 해석 실패로 낸다.
pub async fn check_login(
    host: &impl LoginHost,
    agent: AgentKind,
    environment: &Environment,
    path: &str,
    limit: Duration,
) -> LoginStatus {
    let args: &[&str] = match agent {
        AgentKind::Claude => &CLAUDE_STATUS_ARGS,
        AgentKind::Codex => &CODEX_STATUS_ARGS,
    };
    let failed = |reason| LoginStatus::Failed { reason };
    let output = match tokio::time::timeout(limit, host.run(environment, path, args)).await {
        Err(_) => return failed(LoginFailure::Timeout),
        Ok(None) => return failed(LoginFailure::LaunchFailed),
        Ok(Some(output)) => output,
    };
    let status = match agent {
        AgentKind::Claude => claude_status(&output.stdout),
        AgentKind::Codex => codex_status(&output.stdout, &output.stderr),
    };
    status.unwrap_or_else(|| failed(LoginFailure::UnreadableOutput))
}

/// 감지 결과에서 `agent`와 `environment`가 같고 설치됨인 항목을 찾아 그 실행 파일로 로그인 상태를 확인한다.
/// 그런 항목이 없으면 CLI를 실행하지 않고 `NotInstalled` 실패를 준다. 그 밖의 결과와 시간 제한은 `check_login`과 같다.
pub async fn installed_login(
    host: &impl LoginHost,
    detection: &Detection,
    agent: AgentKind,
    environment: &Environment,
    limit: Duration,
) -> LoginStatus {
    match installed_path(detection, agent, environment) {
        Some(path) => check_login(host, agent, environment, &path, limit).await,
        None => LoginStatus::Failed {
            reason: LoginFailure::NotInstalled,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::login::domain::model::{LoginFailure, LoginMethod};
    use crate::login::host::{CliOutput, CLAUDE_STATUS_ARGS, CODEX_STATUS_ARGS};
    use tokio::time::Instant;

    /// 가짜 CLI의 반응.
    #[derive(Clone)]
    enum Reply {
        /// `after`만큼 걸려 끝나고 출력을 준다.
        Output { after: Duration, output: CliOutput },
        /// 띄우지 못한다.
        LaunchFailed,
        /// 끝나지 않는다.
        Hang,
    }

    /// 정해 둔 환경, 경로, 인자로 불렸을 때만 `reply`대로 반응하고, 다르게 불리면 띄우지 못한 것으로 답한다.
    struct FakeHost {
        environment: Environment,
        path: &'static str,
        args: &'static [&'static str],
        reply: Reply,
    }

    impl LoginHost for FakeHost {
        async fn run(
            &self,
            environment: &Environment,
            path: &str,
            args: &[&str],
        ) -> Option<CliOutput> {
            if environment != &self.environment || path != self.path || args != self.args {
                return None;
            }
            match self.reply.clone() {
                Reply::Output { after, output } => {
                    tokio::time::sleep(after).await;
                    Some(output)
                }
                Reply::LaunchFailed => None,
                Reply::Hang => std::future::pending().await,
            }
        }
    }

    fn ubuntu() -> Environment {
        Environment::Wsl {
            distro: "Ubuntu".to_string(),
        }
    }

    fn output(stdout: &str, stderr: &str) -> CliOutput {
        CliOutput {
            stdout: stdout.to_string(),
            stderr: stderr.to_string(),
        }
    }

    fn claude_host(environment: Environment, reply: Reply) -> FakeHost {
        FakeHost {
            environment,
            path: "/usr/local/bin/claude",
            args: &CLAUDE_STATUS_ARGS,
            reply,
        }
    }

    fn codex_host(environment: Environment, reply: Reply) -> FakeHost {
        FakeHost {
            environment,
            path: "/usr/bin/codex",
            args: &CODEX_STATUS_ARGS,
            reply,
        }
    }

    fn immediately(stdout: &str, stderr: &str) -> Reply {
        Reply::Output {
            after: Duration::ZERO,
            output: output(stdout, stderr),
        }
    }

    fn failed(reason: LoginFailure) -> LoginStatus {
        LoginStatus::Failed { reason }
    }

    #[tokio::test(start_paused = true)]
    async fn fr_agent_009_claude_subscription_is_logged_in() {
        let host = claude_host(
            Environment::Macos,
            immediately(
                r#"{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}"#,
                "",
            ),
        );
        let got = check_login(
            &host,
            AgentKind::Claude,
            &Environment::Macos,
            "/usr/local/bin/claude",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(
            got,
            LoginStatus::LoggedIn {
                method: Some(LoginMethod::Subscription)
            }
        );
    }

    #[tokio::test(start_paused = true)]
    async fn fr_agent_009_wsl_codex_logged_out() {
        // 로그인 안 됨에서 Codex는 결과 문장을 stderr로 낸다
        let host = codex_host(ubuntu(), immediately("", "Not logged in\n"));
        let got = check_login(
            &host,
            AgentKind::Codex,
            &ubuntu(),
            "/usr/bin/codex",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(got, LoginStatus::LoggedOut);
    }

    #[tokio::test(start_paused = true)]
    async fn fr_agent_009_windows_codex_api_key() {
        let host = codex_host(
            Environment::Windows,
            immediately("", "Logged in using an API key - sk-proj-***ABCD\n"),
        );
        let got = check_login(
            &host,
            AgentKind::Codex,
            &Environment::Windows,
            "/usr/bin/codex",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(
            got,
            LoginStatus::LoggedIn {
                method: Some(LoginMethod::ApiKey)
            }
        );
    }

    #[tokio::test(start_paused = true)]
    async fn fr_agent_010_launch_failure_is_failed_not_logged_out() {
        let host = codex_host(Environment::Windows, Reply::LaunchFailed);
        let got = check_login(
            &host,
            AgentKind::Codex,
            &Environment::Windows,
            "/usr/bin/codex",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(got, failed(LoginFailure::LaunchFailed));
    }

    #[tokio::test(start_paused = true)]
    async fn fr_agent_010_unreadable_output_is_failed_not_logged_out() {
        let claude = claude_host(
            Environment::Macos,
            immediately("Usage: claude [options]", ""),
        );
        let got = check_login(
            &claude,
            AgentKind::Claude,
            &Environment::Macos,
            "/usr/local/bin/claude",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(got, failed(LoginFailure::UnreadableOutput));

        let codex = codex_host(
            Environment::Macos,
            immediately("", "something went wrong\n"),
        );
        let got = check_login(
            &codex,
            AgentKind::Codex,
            &Environment::Macos,
            "/usr/bin/codex",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(got, failed(LoginFailure::UnreadableOutput));
    }

    #[tokio::test(start_paused = true)]
    async fn fr_agent_010_hanging_cli_is_timeout() {
        let host = codex_host(ubuntu(), Reply::Hang);
        let got = check_login(
            &host,
            AgentKind::Codex,
            &ubuntu(),
            "/usr/bin/codex",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(got, failed(LoginFailure::Timeout));
    }

    #[tokio::test(start_paused = true)]
    async fn sc_agent_002_hanging_cli_fails_within_five_seconds() {
        let host = claude_host(Environment::Macos, Reply::Hang);
        let started = Instant::now();
        let got = check_login(
            &host,
            AgentKind::Claude,
            &Environment::Macos,
            "/usr/local/bin/claude",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(got, failed(LoginFailure::Timeout));
        assert!(started.elapsed() <= Duration::from_secs(5));
    }

    #[tokio::test(start_paused = true)]
    async fn sc_agent_002_answer_within_limit_is_used() {
        // 상한보다 일찍 끝난 CLI의 결과는 시간 초과가 아니라 그 결과로 낸다
        let host = codex_host(
            Environment::Macos,
            Reply::Output {
                after: Duration::from_secs(4),
                output: output("", "Logged in using ChatGPT\n"),
            },
        );
        let got = check_login(
            &host,
            AgentKind::Codex,
            &Environment::Macos,
            "/usr/bin/codex",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(
            got,
            LoginStatus::LoggedIn {
                method: Some(LoginMethod::Subscription)
            }
        );
    }

    #[tokio::test(start_paused = true)]
    async fn sc_agent_002_answer_after_limit_is_timeout() {
        let host = codex_host(
            Environment::Macos,
            Reply::Output {
                after: Duration::from_secs(6),
                output: output("", "Logged in using ChatGPT\n"),
            },
        );
        let got = check_login(
            &host,
            AgentKind::Codex,
            &Environment::Macos,
            "/usr/bin/codex",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(got, failed(LoginFailure::Timeout));
    }

    #[tokio::test(start_paused = true)]
    async fn fr_agent_009_runs_cli_with_detected_path_in_its_environment() {
        // 가짜 CLI는 감지 경로, 요청한 환경, 상태 명령 인자로 불릴 때만 답한다.
        // 다른 경로나 환경으로 부르면 띄우지 못한 것이 되어 로그인됨이 나오지 않는다
        let host = codex_host(ubuntu(), immediately("", "Logged in using ChatGPT\n"));
        let right = check_login(
            &host,
            AgentKind::Codex,
            &ubuntu(),
            "/usr/bin/codex",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(
            right,
            LoginStatus::LoggedIn {
                method: Some(LoginMethod::Subscription)
            }
        );

        let other_path = check_login(
            &host,
            AgentKind::Codex,
            &ubuntu(),
            "/opt/codex",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(other_path, failed(LoginFailure::LaunchFailed));

        let other_environment = check_login(
            &host,
            AgentKind::Codex,
            &Environment::Windows,
            "/usr/bin/codex",
            LOGIN_CHECK_LIMIT,
        )
        .await;
        assert_eq!(other_environment, failed(LoginFailure::LaunchFailed));
    }
}

#[cfg(test)]
mod installed_login_tests {
    use super::*;
    use crate::agent::domain::model::{AgentEntry, AgentStatus, FailureReason, InstallSource};
    use crate::login::domain::model::LoginMethod;
    use crate::login::host::CliOutput;
    use tokio::time::Instant;

    const CLAUDE_LOGGED_IN: &str =
        r#"{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}"#;
    const CLAUDE_LOGGED_OUT: &str =
        r#"{"loggedIn":false,"authMethod":"none","apiProvider":"firstParty"}"#;

    /// `path`를 `environment`에서 부르면 `reply`로 답한다. `reply`가 None이면 끝나지 않는다.
    /// 다르게 불리면 테스트를 실패시킨다.
    struct OnlyHost {
        environment: Environment,
        path: &'static str,
        reply: Option<CliOutput>,
    }

    impl LoginHost for OnlyHost {
        async fn run(
            &self,
            environment: &Environment,
            path: &str,
            _args: &[&str],
        ) -> Option<CliOutput> {
            assert_eq!((environment, path), (&self.environment, self.path));
            match self.reply.clone() {
                Some(output) => Some(output),
                None => std::future::pending().await,
            }
        }
    }

    /// CLI를 띄우지 못하는 호스트.
    struct BrokenHost;

    impl LoginHost for BrokenHost {
        async fn run(&self, _: &Environment, _: &str, _: &[&str]) -> Option<CliOutput> {
            None
        }
    }

    /// CLI를 실행하면 안 되는 경우에 쓴다.
    struct NeverRun;

    impl LoginHost for NeverRun {
        async fn run(
            &self,
            environment: &Environment,
            path: &str,
            _: &[&str],
        ) -> Option<CliOutput> {
            panic!("CLI를 실행함: {environment:?} {path}")
        }
    }

    fn output(stdout: &str, stderr: &str) -> Option<CliOutput> {
        Some(CliOutput {
            stdout: stdout.to_string(),
            stderr: stderr.to_string(),
        })
    }

    fn wsl(distro: &str) -> Environment {
        Environment::Wsl {
            distro: distro.to_string(),
        }
    }

    fn entry(agent: AgentKind, environment: Environment, status: AgentStatus) -> AgentEntry {
        AgentEntry {
            agent,
            environment,
            status,
        }
    }

    fn installed(path: &str) -> AgentStatus {
        AgentStatus::Installed {
            path: path.to_string(),
            version: "1.0.0".to_string(),
            source: InstallSource::Terminal,
        }
    }

    fn detection(entries: Vec<AgentEntry>) -> Detection {
        Detection {
            entries,
            shell_env_failure: None,
        }
    }

    fn mac_claude() -> Detection {
        detection(vec![entry(
            AgentKind::Claude,
            Environment::Macos,
            installed("/opt/claude"),
        )])
    }

    fn mac_claude_host(reply: Option<CliOutput>) -> OnlyHost {
        OnlyHost {
            environment: Environment::Macos,
            path: "/opt/claude",
            reply,
        }
    }

    async fn check_mac_claude(host: &impl LoginHost) -> LoginStatus {
        installed_login(
            host,
            &mac_claude(),
            AgentKind::Claude,
            &Environment::Macos,
            LOGIN_CHECK_LIMIT,
        )
        .await
    }

    const NOT_INSTALLED: LoginStatus = LoginStatus::Failed {
        reason: LoginFailure::NotInstalled,
    };

    #[tokio::test(start_paused = true)]
    async fn fr_start_001_installed_and_logged_in_agent_is_logged_in() {
        let host = mac_claude_host(output(CLAUDE_LOGGED_IN, ""));

        assert_eq!(
            check_mac_claude(&host).await,
            LoginStatus::LoggedIn {
                method: Some(LoginMethod::Subscription)
            }
        );
    }

    #[tokio::test(start_paused = true)]
    async fn fr_start_001_installed_but_logged_out_agent_is_logged_out() {
        let host = mac_claude_host(output(CLAUDE_LOGGED_OUT, ""));

        assert_eq!(check_mac_claude(&host).await, LoginStatus::LoggedOut);
    }

    #[tokio::test(start_paused = true)]
    async fn fr_start_001_login_check_timeout_is_failed_at_the_limit() {
        let started = Instant::now();

        assert_eq!(
            check_mac_claude(&mac_claude_host(None)).await,
            LoginStatus::Failed {
                reason: LoginFailure::Timeout
            }
        );
        assert_eq!(started.elapsed().as_secs(), LOGIN_CHECK_LIMIT.as_secs());
    }

    #[tokio::test(start_paused = true)]
    async fn fr_start_001_login_check_error_is_failed() {
        assert_eq!(
            check_mac_claude(&BrokenHost).await,
            LoginStatus::Failed {
                reason: LoginFailure::LaunchFailed
            }
        );
        assert_eq!(
            check_mac_claude(&mac_claude_host(output("Usage: claude [options]", ""))).await,
            LoginStatus::Failed {
                reason: LoginFailure::UnreadableOutput
            }
        );
    }

    #[tokio::test(start_paused = true)]
    async fn fr_start_001_removed_agent_is_not_installed_even_if_another_agent_is() {
        let detection = detection(vec![
            entry(
                AgentKind::Claude,
                Environment::Macos,
                installed("/opt/claude"),
            ),
            entry(
                AgentKind::Codex,
                Environment::Macos,
                AgentStatus::NotInstalled,
            ),
        ]);

        let got = installed_login(
            &NeverRun,
            &detection,
            AgentKind::Codex,
            &Environment::Macos,
            LOGIN_CHECK_LIMIT,
        )
        .await;

        assert_eq!(got, NOT_INSTALLED);
    }

    #[tokio::test(start_paused = true)]
    async fn fr_start_001_failed_detection_does_not_run_cli() {
        for reason in [
            FailureReason::Timeout,
            FailureReason::VersionUnreadable,
            FailureReason::EnvironmentError {
                message: "wsl.exe failed".to_string(),
            },
        ] {
            let detection = detection(vec![entry(
                AgentKind::Claude,
                Environment::Windows,
                AgentStatus::Failed { reason },
            )]);

            let got = installed_login(
                &NeverRun,
                &detection,
                AgentKind::Claude,
                &Environment::Windows,
                LOGIN_CHECK_LIMIT,
            )
            .await;

            assert_eq!(got, NOT_INSTALLED, "{detection:?}");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn fr_start_001_stopped_wsl_does_not_run_cli() {
        let detection = detection(vec![
            entry(
                AgentKind::Codex,
                Environment::Windows,
                installed("C:\\codex.exe"),
            ),
            entry(AgentKind::Codex, wsl("Ubuntu"), AgentStatus::Stopped),
        ]);

        let got = installed_login(
            &NeverRun,
            &detection,
            AgentKind::Codex,
            &wsl("Ubuntu"),
            LOGIN_CHECK_LIMIT,
        )
        .await;

        assert_eq!(got, NOT_INSTALLED);
    }

    #[tokio::test(start_paused = true)]
    async fn fr_start_001_agent_only_in_another_environment_is_not_installed() {
        let detection = detection(vec![
            entry(
                AgentKind::Codex,
                Environment::Windows,
                installed("C:\\codex.exe"),
            ),
            entry(AgentKind::Codex, wsl("Debian"), installed("/usr/bin/codex")),
        ]);

        let got = installed_login(
            &NeverRun,
            &detection,
            AgentKind::Codex,
            &wsl("Ubuntu"),
            LOGIN_CHECK_LIMIT,
        )
        .await;

        assert_eq!(got, NOT_INSTALLED);
    }

    #[tokio::test(start_paused = true)]
    async fn fr_start_001_empty_detection_is_not_installed() {
        let got = installed_login(
            &NeverRun,
            &detection(vec![]),
            AgentKind::Claude,
            &Environment::Macos,
            LOGIN_CHECK_LIMIT,
        )
        .await;

        assert_eq!(got, NOT_INSTALLED);
    }

    #[tokio::test(start_paused = true)]
    async fn fr_start_001_runs_only_the_saved_agent_of_the_saved_environment() {
        let detection = detection(vec![
            entry(
                AgentKind::Claude,
                wsl("Ubuntu"),
                installed("/usr/bin/claude"),
            ),
            entry(
                AgentKind::Codex,
                Environment::Windows,
                installed("C:\\codex.exe"),
            ),
            entry(AgentKind::Codex, wsl("Debian"), installed("/debian/codex")),
            entry(AgentKind::Codex, wsl("Ubuntu"), installed("/ubuntu/codex")),
        ]);
        let host = OnlyHost {
            environment: wsl("Ubuntu"),
            path: "/ubuntu/codex",
            reply: output("", "Logged in using ChatGPT\n"),
        };

        let got = installed_login(
            &host,
            &detection,
            AgentKind::Codex,
            &wsl("Ubuntu"),
            LOGIN_CHECK_LIMIT,
        )
        .await;

        assert_eq!(
            got,
            LoginStatus::LoggedIn {
                method: Some(LoginMethod::Subscription)
            }
        );
    }
}
