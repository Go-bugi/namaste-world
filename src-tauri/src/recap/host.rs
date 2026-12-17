use crate::agent::domain::model::{AgentKind, Environment};
use crate::login::host::CliOutput;
use std::future::Future;

/// 요약에 쓰는 대화 기록 읽기와 CLI 실행. `platform/`이 OS마다 구현하고, 테스트는 가짜 구현을 쓴다.
pub trait RecapHost: Sync {
    /// 대화 기록 파일 전체. 없거나 읽지 못하면 None. 지금 OS에서 열 수 없는 경로(Windows의 WSL 경로 등)도 None.
    fn read_transcript(&self, path: &str) -> impl Future<Output = Option<String>> + Send;

    /// `environment`에서 `agent` CLI(`path`)를 비대화 모드로 띄워 `prompt`를 표준 입력으로 넘기고, 끝나면 출력을 준다.
    /// 앱 훅이 이 실행을 사용자 질문으로 세지 않도록 훅을 끄고 세션을 남기지 않는다.
    /// 띄우지 못하면 None. future가 버려지면 프로세스 트리를 죽인다.
    fn summarize(
        &self,
        agent: AgentKind,
        environment: &Environment,
        path: &str,
        model: &str,
        prompt: &str,
    ) -> impl Future<Output = Option<CliOutput>> + Send;
}

/// Claude를 한 번 응답하고 끝나는 JSON 출력 모드로 띄우는 인자. 프롬프트는 표준 입력으로 받는다.
/// MCP 서버를 띄우지 않고 세션 기록을 남기지 않는다.
const CLAUDE_RECAP_ARGS: [&str; 5] = [
    "-p",
    "--output-format",
    "json",
    "--strict-mcp-config",
    "--no-session-persistence",
];

/// Codex를 비대화 모드로 띄우는 인자. 읽기 전용 샌드박스로 실행하고 세션 파일을 남기지 않으며 훅을 끈다.
/// 훅 기능 이름은 버전마다 달라 두 이름(`hooks`, 예전 `codex_hooks`)을 모두 끈다.
const CODEX_RECAP_ARGS: [&str; 9] = [
    "exec",
    "--skip-git-repo-check",
    "--ephemeral",
    "--sandbox",
    "read-only",
    "-c",
    "features.hooks=false",
    "-c",
    "features.codex_hooks=false",
];

/// 시작 설정의 "기본 모델" 값. 이 값이면 `--model`을 넘기지 않고 CLI 설정을 따른다.
const DEFAULT_MODEL: &str = "default";

/// 요약 CLI의 인자.
/// Claude는 `settings`(훅을 끄는 설정 JSON이나 그 파일 경로)를 `--settings`로 넘긴다. Codex는 쓰지 않는다.
/// `empty_arg`가 false면 빈 인자가 필요한 `--tools ""`를 뺀다. npm 래퍼(`claude.cmd`)는 빈 인자를 넘기면 실행이 거부되기 때문이다.
pub fn recap_args(agent: AgentKind, model: &str, settings: &str, empty_arg: bool) -> Vec<String> {
    let model = model.trim();
    let model_args = (!model.is_empty() && model != DEFAULT_MODEL)
        .then(|| ["--model".to_owned(), model.to_owned()])
        .into_iter()
        .flatten();
    match agent {
        AgentKind::Claude => CLAUDE_RECAP_ARGS
            .iter()
            .map(|arg| (*arg).to_owned())
            .chain(model_args)
            .chain(
                empty_arg
                    .then(|| ["--tools".to_owned(), String::new()])
                    .into_iter()
                    .flatten(),
            )
            .chain(["--settings".to_owned(), settings.to_owned()])
            .collect(),
        AgentKind::Codex => CODEX_RECAP_ARGS
            .iter()
            .map(|arg| (*arg).to_owned())
            .chain(model_args)
            // 프롬프트를 표준 입력에서 읽는다
            .chain(["-".to_owned()])
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_args_pass_model_tools_and_settings() {
        let args = recap_args(AgentKind::Claude, "sonnet", "{}", true);
        assert_eq!(
            args,
            [
                "-p",
                "--output-format",
                "json",
                "--strict-mcp-config",
                "--no-session-persistence",
                "--model",
                "sonnet",
                "--tools",
                "",
                "--settings",
                "{}"
            ]
        );
    }

    #[test]
    fn claude_args_skip_default_model_and_empty_arg() {
        let args = recap_args(AgentKind::Claude, "default", "C:\\t.json", false);
        assert!(!args.iter().any(|a| a == "--model" || a == "--tools"));
        assert_eq!(args[args.len() - 2..], ["--settings", "C:\\t.json"]);
    }

    #[test]
    fn codex_args_read_prompt_from_stdin() {
        let args = recap_args(AgentKind::Codex, "gpt-5.6-sol", "ignored", true);
        assert_eq!(args[0], "exec");
        assert!(args.contains(&"features.hooks=false".to_owned()));
        assert_eq!(args[args.len() - 3..], ["--model", "gpt-5.6-sol", "-"]);
    }
}
