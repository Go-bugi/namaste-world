use super::domain::model::{RecapError, RecapRequest, RecapSummary};
use super::domain::parse::{claude_error, claude_result, summary_from_text};
use super::domain::prompt::{build_prompt, truncate, SessionInput, PROMPT_BUDGET};
use super::domain::transcript::turns_in;
use super::host::RecapHost;
use crate::agent::domain::model::{AgentKind, Environment};
use crate::login::host::CliOutput;
use std::time::Duration;

/// 요약 한 번의 상한. 비대화 모드 CLI는 모델 응답까지 기다리므로 다른 CLI 호출보다 길게 준다.
pub const RECAP_LIMIT: Duration = Duration::from_secs(120);

/// 플랫폼이 프로세스에 거는 상한. `RECAP_LIMIT`보다 조금 길게 잡아 시간 초과가 늘 `Timeout`으로 보고되게 한다.
pub const RECAP_PROCESS_LIMIT: Duration = Duration::from_secs(125);

/// 실패 이유에 담는 출력 앞부분의 최대 글자 수.
const DETAIL_CHARS: usize = 300;

/// 요청의 Claude 세션마다 기록을 읽고 `turns_in`으로 뽑는다. 턴이 하나라도 있는 세션이 없으면 `NoTranscript`(CLI 실행 없음).
/// 있으면 `build_prompt` → CLI 실행(`limit`) → `summary_from_text`(요청의 세션 ID들).
/// 에러: 시간 초과 `Timeout`, 띄우지 못함 `SpawnFailed`, 해석 실패 `BadOutput`.
pub async fn summarize(
    host: &impl RecapHost,
    agent: AgentKind,
    environment: &Environment,
    path: &str,
    model: &str,
    request: &RecapRequest,
    limit: Duration,
) -> Result<RecapSummary, RecapError> {
    let mut inputs = Vec::new();
    for session in &request.sessions {
        // Codex 기록은 읽지 않는다. 그 세션은 질문 수에만 들어간다
        if session.agent != AgentKind::Claude {
            continue;
        }
        let Some(transcript_path) = session.transcript_path.as_deref() else {
            continue;
        };
        let Some(jsonl) = host.read_transcript(transcript_path).await else {
            continue;
        };
        let turns = turns_in(&jsonl, &request.since, &request.until);
        if !turns.is_empty() {
            inputs.push(SessionInput {
                session: session.clone(),
                turns,
            });
        }
    }
    if inputs.is_empty() {
        return Err(RecapError::NoTranscript);
    }

    let prompt = build_prompt(&inputs, PROMPT_BUDGET);
    let output = tokio::time::timeout(
        limit,
        host.summarize(agent, environment, path, model, &prompt),
    )
    .await
    .map_err(|_| RecapError::Timeout)?
    .ok_or(RecapError::SpawnFailed)?;
    let text = match agent {
        AgentKind::Claude => claude_result(&output.stdout),
        // `codex exec`는 마지막 응답만 stdout으로 내고 진행 상황은 stderr로 낸다
        AgentKind::Codex => Some(output.stdout.clone()),
    };
    let ids: Vec<&str> = inputs
        .iter()
        .map(|input| input.session.session_id.as_str())
        .collect();
    text.as_deref()
        .and_then(|text| summary_from_text(text, &ids))
        .ok_or_else(|| RecapError::BadOutput {
            detail: detail(agent, &output),
        })
}

/// 실패 원인을 짐작할 수 있는 문장. Claude 에러 응답이면 그 문장, 아니면 stderr, 그것도 없으면 stdout 앞부분이다.
fn detail(agent: AgentKind, output: &CliOutput) -> String {
    let claude = match agent {
        AgentKind::Claude => claude_error(&output.stdout),
        AgentKind::Codex => None,
    };
    let text = claude.unwrap_or_else(|| {
        if output.stderr.trim().is_empty() {
            output.stdout.clone()
        } else {
            output.stderr.clone()
        }
    });
    truncate(text.trim(), DETAIL_CHARS)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::recap::domain::model::{RecapSessionRef, RecapSessionSummary};
    use serde_json::{json, Value};
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};

    const SINCE: &str = "2026-12-02T09:00:00.000Z";
    const UNTIL: &str = "2026-12-02T18:00:00.000Z";

    /// 요약 CLI가 어떻게 끝나는지.
    #[derive(Clone)]
    enum Cli {
        Output(CliOutput),
        SpawnFails,
        Hangs,
    }

    /// 경로별 대화 기록과 정해 둔 CLI 결과를 돌려준다. 읽은 경로와 넘어온 프롬프트를 남긴다.
    struct FakeHost {
        transcripts: HashMap<String, String>,
        cli: Cli,
        read_paths: Mutex<Vec<String>>,
        prompts: Mutex<Vec<String>>,
        dropped: Arc<AtomicBool>,
    }

    impl FakeHost {
        fn new(transcripts: &[(&str, String)], cli: Cli) -> Self {
            FakeHost {
                transcripts: transcripts
                    .iter()
                    .map(|(path, text)| ((*path).to_owned(), text.clone()))
                    .collect(),
                cli,
                read_paths: Mutex::new(Vec::new()),
                prompts: Mutex::new(Vec::new()),
                dropped: Arc::new(AtomicBool::new(false)),
            }
        }

        fn cli_calls(&self) -> usize {
            self.prompts.lock().unwrap().len()
        }
    }

    /// 버려지면 표시를 남긴다. 시간 초과 때 CLI 실행 future가 버려져 프로세스가 끝나는지 본다.
    struct DropFlag(Arc<AtomicBool>);

    impl Drop for DropFlag {
        fn drop(&mut self) {
            self.0.store(true, Ordering::SeqCst);
        }
    }

    impl RecapHost for FakeHost {
        async fn read_transcript(&self, path: &str) -> Option<String> {
            self.read_paths.lock().unwrap().push(path.to_owned());
            self.transcripts.get(path).cloned()
        }

        async fn summarize(
            &self,
            _agent: AgentKind,
            _environment: &Environment,
            _path: &str,
            _model: &str,
            prompt: &str,
        ) -> Option<CliOutput> {
            self.prompts.lock().unwrap().push(prompt.to_owned());
            match self.cli.clone() {
                Cli::Output(output) => Some(output),
                Cli::SpawnFails => None,
                Cli::Hangs => {
                    let _flag = DropFlag(self.dropped.clone());
                    std::future::pending::<()>().await;
                    None
                }
            }
        }
    }

    fn line(kind: &str, at: &str, content: Value) -> String {
        json!({
            "type": kind,
            "isSidechain": false,
            "timestamp": at,
            "message": { "role": kind, "content": content }
        })
        .to_string()
    }

    /// 기간 안에 질문 하나, 답변 하나, 실패한 도구 하나가 있는 기록.
    fn transcript(question: &str) -> String {
        [
            line("user", "2026-12-02T10:00:00.000Z", json!(question)),
            line(
                "assistant",
                "2026-12-02T10:00:01.000Z",
                json!([{ "type": "thinking", "thinking": "THINKING_SECRET" }]),
            ),
            line(
                "assistant",
                "2026-12-02T10:00:02.000Z",
                json!([{ "type": "text", "text": "확인해 볼게요" }]),
            ),
            line(
                "assistant",
                "2026-12-02T10:00:03.000Z",
                json!([{ "type": "tool_use", "id": "toolu_1", "name": "Bash", "input": {} }]),
            ),
            line(
                "user",
                "2026-12-02T10:00:04.000Z",
                json!([{ "type": "tool_result", "tool_use_id": "toolu_1", "is_error": true, "content": "RESULT_BODY_SECRET" }]),
            ),
        ]
        .join("\n")
    }

    fn claude(id: &str, path: Option<&str>) -> RecapSessionRef {
        RecapSessionRef {
            agent: AgentKind::Claude,
            session_id: id.to_owned(),
            transcript_path: path.map(str::to_owned),
            folder: Some("app".to_owned()),
            questions: 1,
        }
    }

    fn codex(id: &str, path: Option<&str>) -> RecapSessionRef {
        RecapSessionRef {
            agent: AgentKind::Codex,
            ..claude(id, path)
        }
    }

    fn request(sessions: Vec<RecapSessionRef>) -> RecapRequest {
        RecapRequest {
            sessions,
            since: SINCE.to_owned(),
            until: UNTIL.to_owned(),
        }
    }

    /// `claude -p --output-format json`의 성공 응답.
    fn claude_ok(result: &Value) -> Cli {
        Cli::Output(CliOutput {
            stdout: json!({ "type": "result", "is_error": false, "result": result.to_string() })
                .to_string(),
            stderr: String::new(),
        })
    }

    fn summary_json(ids: &[&str]) -> Value {
        json!({ "sessions": ids.iter().map(|id| json!({
            "id": id,
            "workType": "버그 수정",
            "done": ["원인을 찾았어요", "고쳤어요"],
            "difficulty": "테스트가 실패했어요"
        })).collect::<Vec<_>>() })
    }

    async fn run(host: &FakeHost, request: &RecapRequest) -> Result<RecapSummary, RecapError> {
        summarize(
            host,
            AgentKind::Claude,
            &Environment::Macos,
            "claude",
            "sonnet",
            request,
            RECAP_LIMIT,
        )
        .await
    }

    #[tokio::test]
    async fn fr_recap_004_returns_summary_per_session() {
        let host = FakeHost::new(
            &[("/t/s1.jsonl", transcript("버그 고쳐 줘"))],
            claude_ok(&summary_json(&["s1"])),
        );
        let got = run(&host, &request(vec![claude("s1", Some("/t/s1.jsonl"))])).await;
        assert_eq!(
            got,
            Ok(RecapSummary {
                sessions: vec![RecapSessionSummary {
                    session_id: "s1".to_owned(),
                    work_type: "버그 수정".to_owned(),
                    done: vec!["원인을 찾았어요".to_owned(), "고쳤어요".to_owned()],
                    difficulty: "테스트가 실패했어요".to_owned(),
                }]
            })
        );
        assert_eq!(host.cli_calls(), 1);
    }

    #[tokio::test]
    async fn fr_recap_003_prompt_has_question_answer_and_trouble_but_no_result_body_or_thinking() {
        let host = FakeHost::new(
            &[("/t/s1.jsonl", transcript("창이 안 떠"))],
            claude_ok(&summary_json(&["s1"])),
        );
        let _ = run(&host, &request(vec![claude("s1", Some("/t/s1.jsonl"))])).await;
        let prompts = host.prompts.lock().unwrap();
        assert_eq!(prompts.len(), 1);
        let prompt = &prompts[0];
        assert!(prompt.contains("창이 안 떠"));
        assert!(prompt.contains("확인해 볼게요"));
        assert!(prompt.contains("[막힘] Bash 실패"));
        assert!(!prompt.contains("RESULT_BODY_SECRET"));
        assert!(!prompt.contains("THINKING_SECRET"));
    }

    #[tokio::test]
    async fn fr_recap_003_missing_transcript_does_not_stop_the_recap() {
        let host = FakeHost::new(
            &[("/t/s1.jsonl", transcript("살아 있는 기록"))],
            claude_ok(&summary_json(&["s1"])),
        );
        let got = run(
            &host,
            &request(vec![
                claude("s1", Some("/t/s1.jsonl")),
                claude("s2", Some("/t/missing.jsonl")),
            ]),
        )
        .await;
        assert!(got.is_ok());
        assert_eq!(host.cli_calls(), 1);
    }

    #[tokio::test]
    async fn fr_recap_006_all_codex_sessions_skip_cli_with_no_transcript() {
        let host = FakeHost::new(
            &[("/t/c1.jsonl", transcript("코덱스 질문"))],
            claude_ok(&summary_json(&["c1"])),
        );
        let got = run(&host, &request(vec![codex("c1", Some("/t/c1.jsonl"))])).await;
        assert_eq!(got, Err(RecapError::NoTranscript));
        assert_eq!(host.cli_calls(), 0);
    }

    #[tokio::test]
    async fn fr_recap_003_codex_transcript_is_not_read() {
        let host = FakeHost::new(
            &[
                ("/t/s1.jsonl", transcript("클로드 질문")),
                ("/t/c1.jsonl", transcript("코덱스 질문")),
            ],
            claude_ok(&summary_json(&["s1"])),
        );
        let _ = run(
            &host,
            &request(vec![
                claude("s1", Some("/t/s1.jsonl")),
                codex("c1", Some("/t/c1.jsonl")),
            ]),
        )
        .await;
        assert!(!host
            .read_paths
            .lock()
            .unwrap()
            .contains(&"/t/c1.jsonl".to_owned()));
        assert!(!host.prompts.lock().unwrap()[0].contains("코덱스 질문"));
    }

    #[tokio::test]
    async fn fr_recap_006_missing_files_skip_cli_with_no_transcript() {
        let host = FakeHost::new(&[], claude_ok(&summary_json(&["s1"])));
        let got = run(
            &host,
            &request(vec![
                claude("s1", Some("/t/gone.jsonl")),
                claude("s2", None),
            ]),
        )
        .await;
        assert_eq!(got, Err(RecapError::NoTranscript));
        assert_eq!(host.cli_calls(), 0);
    }

    #[tokio::test]
    async fn fr_recap_006_transcript_without_turns_in_period_is_no_transcript() {
        let outside = line("user", "2026-12-01T10:00:00.000Z", json!("어제 질문"));
        let host = FakeHost::new(
            &[("/t/s1.jsonl", outside)],
            claude_ok(&summary_json(&["s1"])),
        );
        let got = run(&host, &request(vec![claude("s1", Some("/t/s1.jsonl"))])).await;
        assert_eq!(got, Err(RecapError::NoTranscript));
        assert_eq!(host.cli_calls(), 0);
    }

    #[tokio::test]
    async fn fr_recap_006_cli_that_cannot_start_is_spawn_failed() {
        let host = FakeHost::new(&[("/t/s1.jsonl", transcript("질문"))], Cli::SpawnFails);
        let got = run(&host, &request(vec![claude("s1", Some("/t/s1.jsonl"))])).await;
        assert_eq!(got, Err(RecapError::SpawnFailed));
    }

    #[tokio::test]
    async fn fr_recap_006_unreadable_answer_is_bad_output() {
        let host = FakeHost::new(
            &[("/t/s1.jsonl", transcript("질문"))],
            Cli::Output(CliOutput {
                stdout: json!({ "type": "result", "is_error": false, "result": "요약 못 했어요" })
                    .to_string(),
                stderr: String::new(),
            }),
        );
        let got = run(&host, &request(vec![claude("s1", Some("/t/s1.jsonl"))])).await;
        assert!(matches!(got, Err(RecapError::BadOutput { .. })), "{got:?}");
    }

    #[tokio::test]
    async fn fr_recap_006_claude_error_response_is_bad_output() {
        let host = FakeHost::new(
            &[("/t/s1.jsonl", transcript("질문"))],
            Cli::Output(CliOutput {
                stdout: json!({ "type": "result", "is_error": true, "result": "Not logged in" })
                    .to_string(),
                stderr: String::new(),
            }),
        );
        let got = run(&host, &request(vec![claude("s1", Some("/t/s1.jsonl"))])).await;
        assert!(matches!(got, Err(RecapError::BadOutput { .. })), "{got:?}");
    }

    #[tokio::test]
    async fn fr_recap_004_summary_keeps_only_requested_session_ids() {
        let host = FakeHost::new(
            &[("/t/s1.jsonl", transcript("질문"))],
            claude_ok(&summary_json(&["s1", "stranger"])),
        );
        let got = run(&host, &request(vec![claude("s1", Some("/t/s1.jsonl"))]))
            .await
            .expect("요약");
        let ids: Vec<&str> = got.sessions.iter().map(|s| s.session_id.as_str()).collect();
        assert_eq!(ids, vec!["s1"]);
    }

    #[tokio::test(start_paused = true)]
    async fn sc_recap_001_hanging_cli_times_out_at_limit_and_is_dropped() {
        let host = FakeHost::new(&[("/t/s1.jsonl", transcript("질문"))], Cli::Hangs);
        let started = tokio::time::Instant::now();
        let got = run(&host, &request(vec![claude("s1", Some("/t/s1.jsonl"))])).await;
        assert_eq!(got, Err(RecapError::Timeout));
        assert!(started.elapsed() >= RECAP_LIMIT);
        assert!(started.elapsed() < RECAP_LIMIT + Duration::from_secs(1));
        assert!(
            host.dropped.load(Ordering::SeqCst),
            "CLI 실행이 끝나 있어야 한다"
        );
    }

    #[test]
    fn sc_recap_001_limit_is_120_seconds() {
        assert_eq!(RECAP_LIMIT, Duration::from_secs(120));
    }
}
