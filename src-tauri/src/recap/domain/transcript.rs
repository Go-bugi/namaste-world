//! Claude Code 대화 기록(jsonl)에서 기간 안의 대화를 질문 단위로 뽑는다.

use serde_json::Value;
use std::collections::HashMap;

/// 도구 결과 문장에 이 조각이 있으면(대소문자 구분 없음) 사용자가 거부했거나 훅이 막은 것으로 본다.
pub const DENIAL_MARKERS: [&str; 5] = [
    "doesn't want to proceed",
    "rejected",
    "denied",
    "blocked by",
    "hook",
];

/// 대화 기록에서 뽑은 도구 문제. 결과 본문은 담지 않는다.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ToolTrouble {
    /// 도구 실행이 실패했다.
    Failed { tool: String },
    /// 사용자가 거부했거나 훅이 막았다.
    Denied { tool: String },
}

/// 질문 하나와 그 뒤의 답변, 도구 문제.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Turn {
    /// 질문 줄의 timestamp(ISO 8601).
    pub at: String,
    pub question: String,
    /// 텍스트 답변을 이어 붙인 것.
    pub answer: String,
    pub troubles: Vec<ToolTrouble>,
}

/// Claude Code 대화 기록(jsonl 전체)에서 `since` 이상 `until` 이하인 줄만 보고 질문 단위로 묶는다.
/// - 해석할 수 없는 줄, `isSidechain: true`, `isMeta: true` 줄은 건너뛴다.
/// - 사용자 줄의 텍스트(문자열이거나 text 블록)가 질문이다. `<`로 시작하는 명령·시스템 줄은 질문이 아니다.
/// - 어시스턴트 줄의 text 블록만 답변에 붙인다. thinking, tool_use 블록은 넣지 않는다.
/// - tool_result 블록이 `is_error: true`면 tool_use_id로 찾은 도구 이름으로 문제를 남긴다.
///   결과 문장이 거부 표시(`DENIAL_MARKERS`)를 담으면 Denied, 아니면 Failed다.
/// - 첫 질문 전의 답변과 문제는 버린다.
///
/// timestamp 비교는 같은 형식(UTC, `Z`)의 ISO 문자열 사전순 비교다.
pub fn turns_in(jsonl: &str, since: &str, until: &str) -> Vec<Turn> {
    let mut turns: Vec<Turn> = Vec::new();
    let mut tools: HashMap<String, String> = HashMap::new();
    for line in jsonl.lines() {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if flag(&value, "isSidechain") || flag(&value, "isMeta") {
            continue;
        }
        let Some(at) = value.get("timestamp").and_then(Value::as_str) else {
            continue;
        };
        if at < since || at > until {
            continue;
        }
        let content = value
            .get("message")
            .and_then(|message| message.get("content"));
        match value.get("type").and_then(Value::as_str) {
            Some("user") => {
                if let Some(question) = content.and_then(question_text) {
                    turns.push(Turn {
                        at: at.to_owned(),
                        question,
                        answer: String::new(),
                        troubles: Vec::new(),
                    });
                } else if let (Some(turn), Some(blocks)) =
                    (turns.last_mut(), content.and_then(Value::as_array))
                {
                    turn.troubles
                        .extend(blocks.iter().filter_map(|block| trouble(block, &tools)));
                }
            }
            Some("assistant") => {
                for block in content.and_then(Value::as_array).into_iter().flatten() {
                    match block.get("type").and_then(Value::as_str) {
                        Some("tool_use") => {
                            if let (Some(id), Some(name)) = (
                                block.get("id").and_then(Value::as_str),
                                block.get("name").and_then(Value::as_str),
                            ) {
                                tools.insert(id.to_owned(), name.to_owned());
                            }
                        }
                        Some("text") => {
                            let text = block.get("text").and_then(Value::as_str).unwrap_or("");
                            // 첫 질문 전의 답변은 버린다
                            if let Some(turn) = turns.last_mut() {
                                append(&mut turn.answer, text);
                            }
                        }
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    turns
}

fn flag(value: &Value, key: &str) -> bool {
    value.get(key).and_then(Value::as_bool) == Some(true)
}

/// 사용자 줄의 질문 글. 문자열이거나 text 블록이다. 비었거나 `<`로 시작하는 명령·시스템 줄이면 None.
/// text 블록은 하나씩 본다. IDE나 데스크톱 앱이 질문 앞에 붙이는 `<ide_opened_file>` 같은 블록만 빼고 나머지를 질문으로 쓴다.
fn question_text(content: &Value) -> Option<String> {
    let text = match content {
        Value::String(text) => text.trim().to_owned(),
        Value::Array(blocks) => blocks
            .iter()
            .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|block| block.get("text").and_then(Value::as_str))
            .map(str::trim)
            .filter(|text| !text.is_empty() && !text.starts_with('<'))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => return None,
    };
    (!text.is_empty() && !text.starts_with('<')).then_some(text)
}

/// 실패한 tool_result 블록이면 그 도구의 문제. 결과 문장은 판정에만 쓰고 담지 않는다.
fn trouble(block: &Value, tools: &HashMap<String, String>) -> Option<ToolTrouble> {
    if block.get("type").and_then(Value::as_str) != Some("tool_result")
        || block.get("is_error").and_then(Value::as_bool) != Some(true)
    {
        return None;
    }
    let tool = block
        .get("tool_use_id")
        .and_then(Value::as_str)
        .and_then(|id| tools.get(id))
        .cloned()
        .unwrap_or_else(|| "도구".to_owned());
    let result = result_text(block.get("content")).to_lowercase();
    Some(
        if DENIAL_MARKERS.iter().any(|marker| result.contains(marker)) {
            ToolTrouble::Denied { tool }
        } else {
            ToolTrouble::Failed { tool }
        },
    )
}

/// tool_result의 content. 문자열이거나 text 블록 배열이다.
fn result_text(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(blocks)) => blocks
            .iter()
            .filter_map(|block| block.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(" "),
        _ => String::new(),
    }
}

/// 답변 글을 공백 하나로 이어 붙인다.
fn append(answer: &mut String, text: &str) {
    let text = text.trim();
    if text.is_empty() {
        return;
    }
    if !answer.is_empty() {
        answer.push(' ');
    }
    answer.push_str(text);
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    use serde_json::{json, Value};

    const SINCE: &str = "2026-12-02T09:00:00.000Z";
    const UNTIL: &str = "2026-12-02T18:00:00.000Z";

    /// Claude Code가 사용자 질문으로 쓰는 줄.
    fn user(at: &str, text: &str) -> Value {
        json!({
            "type": "user",
            "isSidechain": false,
            "timestamp": at,
            "message": { "role": "user", "content": text }
        })
    }

    /// 어시스턴트 줄. 블록 하나씩 따로 쓰인다.
    fn assistant(at: &str, block: Value) -> Value {
        json!({
            "type": "assistant",
            "isSidechain": false,
            "timestamp": at,
            "message": { "role": "assistant", "content": [block] }
        })
    }

    fn text(t: &str) -> Value {
        json!({ "type": "text", "text": t })
    }

    fn tool_use(id: &str, name: &str) -> Value {
        json!({ "type": "tool_use", "id": id, "name": name, "input": { "command": "pnpm test" } })
    }

    fn tool_result(at: &str, id: &str, is_error: bool, content: &str) -> Value {
        json!({
            "type": "user",
            "isSidechain": false,
            "timestamp": at,
            "message": {
                "role": "user",
                "content": [{ "type": "tool_result", "tool_use_id": id, "is_error": is_error, "content": content }]
            }
        })
    }

    fn jsonl(lines: &[Value]) -> String {
        lines
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn with(mut line: Value, key: &str, value: Value) -> Value {
        line[key] = value;
        line
    }

    #[test]
    fn fr_recap_003_extracts_question_answer_and_failed_tool_without_result_body() {
        let log = jsonl(&[
            user("2026-12-02T10:00:00.000Z", "테스트가 왜 깨져?"),
            assistant(
                "2026-12-02T10:00:01.000Z",
                json!({ "type": "thinking", "thinking": "THINKING_SECRET" }),
            ),
            assistant("2026-12-02T10:00:02.000Z", text("원인을 찾아볼게요")),
            assistant("2026-12-02T10:00:03.000Z", tool_use("toolu_1", "Bash")),
            tool_result(
                "2026-12-02T10:00:04.000Z",
                "toolu_1",
                true,
                "Exit code 1\nRESULT_BODY_SECRET",
            ),
        ]);
        let turns = turns_in(&log, SINCE, UNTIL);
        assert_eq!(
            turns,
            vec![Turn {
                at: "2026-12-02T10:00:00.000Z".to_owned(),
                question: "테스트가 왜 깨져?".to_owned(),
                answer: "원인을 찾아볼게요".to_owned(),
                troubles: vec![ToolTrouble::Failed {
                    tool: "Bash".to_owned()
                }],
            }]
        );
    }

    #[test]
    fn fr_recap_003_successful_tool_result_is_not_a_trouble() {
        let log = jsonl(&[
            user("2026-12-02T10:00:00.000Z", "빌드해 줘"),
            assistant("2026-12-02T10:00:01.000Z", tool_use("toolu_1", "Bash")),
            tool_result("2026-12-02T10:00:02.000Z", "toolu_1", false, "ok"),
            assistant("2026-12-02T10:00:03.000Z", text("빌드했어요")),
        ]);
        let turns = turns_in(&log, SINCE, UNTIL);
        assert_eq!(turns.len(), 1);
        assert_eq!(turns[0].troubles, vec![]);
        assert_eq!(turns[0].answer, "빌드했어요");
    }

    #[test]
    fn fr_recap_003_user_rejection_is_denied() {
        let log = jsonl(&[
            user("2026-12-02T10:00:00.000Z", "파일 고쳐 줘"),
            assistant("2026-12-02T10:00:01.000Z", tool_use("toolu_9", "Edit")),
            tool_result(
                "2026-12-02T10:00:02.000Z",
                "toolu_9",
                true,
                "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.",
            ),
        ]);
        let turns = turns_in(&log, SINCE, UNTIL);
        assert_eq!(turns.len(), 1);
        assert_eq!(
            turns[0].troubles,
            vec![ToolTrouble::Denied {
                tool: "Edit".to_owned()
            }]
        );
    }

    /// 질문 하나 뒤에 결과 문장이 `content`인 실패한 Bash 실행이 있는 기록의 도구 문제.
    fn troubles_for(content: &str) -> Vec<ToolTrouble> {
        let log = jsonl(&[
            user("2026-12-02T10:00:00.000Z", "질문"),
            assistant("2026-12-02T10:00:01.000Z", tool_use("toolu_5", "Bash")),
            tool_result("2026-12-02T10:00:02.000Z", "toolu_5", true, content),
        ]);
        turns_in(&log, SINCE, UNTIL)
            .into_iter()
            .flat_map(|t| t.troubles)
            .collect()
    }

    #[test]
    fn fr_recap_003_denial_markers_make_denied_case_insensitively() {
        let denied = vec![ToolTrouble::Denied {
            tool: "Bash".to_owned(),
        }];
        for content in [
            "The user doesn't want to proceed with this tool use.",
            "Tool use REJECTED by user",
            "Permission Denied for this command",
            "Command Blocked By policy",
            "PreToolUse:Bash HOOK error: not allowed",
        ] {
            assert_eq!(troubles_for(content), denied, "{content}");
        }
    }

    #[test]
    fn fr_recap_003_error_without_denial_marker_is_failed() {
        assert_eq!(
            troubles_for("Exit code 1\nerror: test failed"),
            vec![ToolTrouble::Failed {
                tool: "Bash".to_owned()
            }]
        );
    }

    #[test]
    fn fr_recap_003_context_blocks_before_question_are_skipped() {
        let line = json!({
            "type": "user",
            "isSidechain": false,
            "timestamp": "2026-12-02T10:00:00.000Z",
            "message": { "role": "user", "content": [
                text("<ide_opened_file>The user opened the file src/App.tsx</ide_opened_file>"),
                text("창 위치가 이상해"),
            ] }
        });
        let turns = turns_in(&jsonl(&[line]), SINCE, UNTIL);
        assert_eq!(turns.len(), 1);
        assert_eq!(turns[0].question, "창 위치가 이상해");
    }

    #[test]
    fn fr_recap_003_text_block_question_is_read() {
        let line = json!({
            "type": "user",
            "isSidechain": false,
            "timestamp": "2026-12-02T10:00:00.000Z",
            "message": { "role": "user", "content": [{ "type": "text", "text": "블록 질문" }] }
        });
        let turns = turns_in(&jsonl(&[line]), SINCE, UNTIL);
        assert_eq!(turns.len(), 1);
        assert_eq!(turns[0].question, "블록 질문");
    }

    #[test]
    fn fr_recap_003_two_questions_make_two_turns_in_order() {
        let log = jsonl(&[
            user("2026-12-02T10:00:00.000Z", "첫 질문"),
            assistant("2026-12-02T10:00:01.000Z", text("첫 답")),
            user("2026-12-02T11:00:00.000Z", "둘째 질문"),
            assistant("2026-12-02T11:00:01.000Z", text("둘째 답")),
        ]);
        let turns = turns_in(&log, SINCE, UNTIL);
        let pairs: Vec<(&str, &str)> = turns
            .iter()
            .map(|t| (t.question.as_str(), t.answer.as_str()))
            .collect();
        assert_eq!(pairs, vec![("첫 질문", "첫 답"), ("둘째 질문", "둘째 답")]);
    }

    #[test]
    fn fr_recap_003_joins_several_text_blocks_of_one_answer() {
        let log = jsonl(&[
            user("2026-12-02T10:00:00.000Z", "질문"),
            assistant("2026-12-02T10:00:01.000Z", text("앞 문장")),
            assistant("2026-12-02T10:00:02.000Z", tool_use("toolu_1", "Read")),
            tool_result(
                "2026-12-02T10:00:03.000Z",
                "toolu_1",
                false,
                "FILE_CONTENT_SECRET",
            ),
            assistant("2026-12-02T10:00:04.000Z", text("뒤 문장")),
        ]);
        let turns = turns_in(&log, SINCE, UNTIL);
        assert_eq!(turns.len(), 1);
        assert!(turns[0].answer.contains("앞 문장"));
        assert!(turns[0].answer.contains("뒤 문장"));
        assert!(!turns[0].answer.contains("FILE_CONTENT_SECRET"));
    }

    #[test]
    fn fr_recap_003_sidechain_lines_are_skipped() {
        let log = jsonl(&[
            user("2026-12-02T10:00:00.000Z", "메인 질문"),
            with(
                user("2026-12-02T10:00:01.000Z", "서브에이전트 질문"),
                "isSidechain",
                json!(true),
            ),
            with(
                assistant("2026-12-02T10:00:02.000Z", text("서브에이전트 답")),
                "isSidechain",
                json!(true),
            ),
            assistant("2026-12-02T10:00:03.000Z", text("메인 답")),
        ]);
        let turns = turns_in(&log, SINCE, UNTIL);
        assert_eq!(turns.len(), 1);
        assert_eq!(turns[0].question, "메인 질문");
        assert_eq!(turns[0].answer, "메인 답");
    }

    #[test]
    fn fr_recap_003_lines_outside_period_are_skipped() {
        let log = jsonl(&[
            user("2026-12-02T08:59:59.000Z", "출근 전 질문"),
            assistant("2026-12-02T08:59:59.500Z", text("출근 전 답")),
            user("2026-12-02T10:00:00.000Z", "기간 안 질문"),
            assistant("2026-12-02T10:00:01.000Z", text("기간 안 답")),
            user("2026-12-02T18:00:01.000Z", "퇴근 뒤 질문"),
        ]);
        let turns = turns_in(&log, SINCE, UNTIL);
        let questions: Vec<&str> = turns.iter().map(|t| t.question.as_str()).collect();
        assert_eq!(questions, vec!["기간 안 질문"]);
        assert_eq!(turns[0].answer, "기간 안 답");
    }

    #[test]
    fn fr_recap_003_period_bounds_are_inclusive() {
        let log = jsonl(&[user(SINCE, "시작 시각 질문"), user(UNTIL, "끝 시각 질문")]);
        let questions: Vec<String> = turns_in(&log, SINCE, UNTIL)
            .into_iter()
            .map(|t| t.question)
            .collect();
        assert_eq!(questions, vec!["시작 시각 질문", "끝 시각 질문"]);
    }

    #[test]
    fn fr_recap_003_unknown_and_broken_lines_are_skipped() {
        let log = [
            "not json".to_owned(),
            json!({ "type": "summary", "summary": "요약" }).to_string(),
            json!({ "type": "file-history-snapshot", "snapshot": {} }).to_string(),
            "{\"type\":\"user\"".to_owned(),
            user("2026-12-02T10:00:00.000Z", "살아남는 질문").to_string(),
        ]
        .join("\n");
        let turns = turns_in(&log, SINCE, UNTIL);
        assert_eq!(turns.len(), 1);
        assert_eq!(turns[0].question, "살아남는 질문");
    }

    #[test]
    fn fr_recap_003_meta_and_command_lines_are_not_questions() {
        let log = jsonl(&[
            with(
                user("2026-12-02T10:00:00.000Z", "Caveat: 메타 줄"),
                "isMeta",
                json!(true),
            ),
            user(
                "2026-12-02T10:00:01.000Z",
                "<command-name>/clear</command-name>",
            ),
            user(
                "2026-12-02T10:00:02.000Z",
                "<local-command-stdout></local-command-stdout>",
            ),
            user("2026-12-02T10:00:03.000Z", "진짜 질문"),
        ]);
        let questions: Vec<String> = turns_in(&log, SINCE, UNTIL)
            .into_iter()
            .map(|t| t.question)
            .collect();
        assert_eq!(questions, vec!["진짜 질문"]);
    }

    #[test]
    fn fr_recap_003_answers_and_troubles_before_first_question_are_dropped() {
        let log = jsonl(&[
            assistant("2026-12-02T09:30:00.000Z", text("앞선 답")),
            assistant("2026-12-02T09:30:01.000Z", tool_use("toolu_0", "Bash")),
            tool_result("2026-12-02T09:30:02.000Z", "toolu_0", true, "Exit code 1"),
            user("2026-12-02T10:00:00.000Z", "질문"),
            assistant("2026-12-02T10:00:01.000Z", text("답")),
        ]);
        let turns = turns_in(&log, SINCE, UNTIL);
        assert_eq!(turns.len(), 1);
        assert_eq!(turns[0].answer, "답");
        assert_eq!(turns[0].troubles, vec![]);
    }

    #[test]
    fn fr_recap_003_empty_transcript_has_no_turns() {
        assert_eq!(turns_in("", SINCE, UNTIL), vec![]);
    }

    proptest! {
        #[test]
        fn fr_recap_003_lines_that_are_not_json_objects_give_no_turns(
            lines in prop::collection::vec("[^\n{]*", 0..20)
        ) {
            prop_assert_eq!(turns_in(&lines.join("\n"), SINCE, UNTIL), vec![]);
        }
    }
}
