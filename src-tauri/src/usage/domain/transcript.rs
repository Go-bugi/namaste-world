use crate::agent::domain::model::AgentKind;
use chrono::DateTime;
use serde_json::Value;

/// 에이전트 응답 하나.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Response {
    /// 같은 응답이면 같은 값. Claude Code는 `message.id`, Codex는 `<source>:<누적 total_tokens>`다.
    pub id: String,
    /// 기록된 시각(Unix ms).
    pub at_ms: i64,
    pub tokens: u64,
}

/// 응답 사용량이 들어 있을 수 있는 줄인지. JSON을 해석하기 전에 큰 줄을 거르는 데 쓴다.
/// `parse_line`이 Some인 줄에는 항상 true다.
pub fn may_hold_usage(agent: AgentKind, line: &str) -> bool {
    match agent {
        AgentKind::Claude => line.contains("\"usage\""),
        AgentKind::Codex => line.contains("\"token_count\""),
    }
}

/// 기록 한 줄의 응답. `source`는 그 파일의 경로다. 사용량이 없거나 해석하지 못하는 줄은 None이다.
///
/// - Claude Code: `type`이 `assistant`이고 `message.id`, `message.usage`, `timestamp`가 있는 줄.
///   `input_tokens` + `cache_creation_input_tokens` + `output_tokens`. 없는 항목은 0이다.
/// - Codex: `payload.type`이 `token_count`이고 `payload.info`가 null이 아닌 줄.
///   `last_token_usage`의 (`input_tokens` - `cached_input_tokens`) + `output_tokens`. 음수가 되지 않는다.
///   id에는 `total_token_usage.total_tokens`를 쓴다.
pub fn parse_line(agent: AgentKind, source: &str, line: &str) -> Option<Response> {
    let value: Value = serde_json::from_str(line).ok()?;
    let at = value.get("timestamp")?.as_str()?;
    let at_ms = DateTime::parse_from_rfc3339(at).ok()?.timestamp_millis();
    let (id, tokens) = match agent {
        AgentKind::Claude => claude_usage(&value)?,
        AgentKind::Codex => codex_usage(source, &value)?,
    };
    Some(Response { id, at_ms, tokens })
}

fn claude_usage(value: &Value) -> Option<(String, u64)> {
    if value.get("type")?.as_str()? != "assistant" {
        return None;
    }
    let message = value.get("message")?;
    let id = message.get("id")?.as_str()?.to_owned();
    let usage = message.get("usage").filter(|usage| usage.is_object())?;
    let tokens = count(usage, "input_tokens")
        .saturating_add(count(usage, "cache_creation_input_tokens"))
        .saturating_add(count(usage, "output_tokens"));
    Some((id, tokens))
}

fn codex_usage(source: &str, value: &Value) -> Option<(String, u64)> {
    let payload = value.get("payload")?;
    if payload.get("type")?.as_str()? != "token_count" {
        return None;
    }
    let info = payload.get("info")?;
    let cumulative = info
        .get("total_token_usage")?
        .get("total_tokens")?
        .as_u64()?;
    let last = info
        .get("last_token_usage")
        .filter(|last| last.is_object())?;
    // Codex의 input_tokens에는 캐시에서 읽은 입력이 들어 있다
    let tokens = count(last, "input_tokens")
        .saturating_sub(count(last, "cached_input_tokens"))
        .saturating_add(count(last, "output_tokens"));
    Some((format!("{source}:{cumulative}"), tokens))
}

/// 토큰 수 항목. 없거나 0 이상의 정수가 아니면 0이다.
fn count(usage: &Value, key: &str) -> u64 {
    usage.get(key).and_then(Value::as_u64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    use serde_json::{json, Value};

    const AT: &str = "2026-12-23T01:02:03.456Z";
    // 2026-12-23은 1970-01-01부터 20,810일째다. 20,810일 + 1시간 2분 3.456초
    const AT_MS: i64 = 20_810 * 86_400_000 + 3_723_456;

    fn claude(usage: Value) -> Value {
        json!({
            "type": "assistant",
            "timestamp": AT,
            "sessionId": "s1",
            "message": { "id": "msg_1", "role": "assistant", "usage": usage },
        })
    }

    fn claude_example() -> Value {
        claude(json!({
            "input_tokens": 2,
            "cache_creation_input_tokens": 1_000,
            "cache_read_input_tokens": 36_000,
            "output_tokens": 500,
        }))
    }

    fn codex(input: u64, cached: u64, output: u64, reasoning: u64, cumulative: u64) -> Value {
        json!({
            "timestamp": AT,
            "type": "event_msg",
            "payload": {
                "type": "token_count",
                "info": {
                    "total_token_usage": { "total_tokens": cumulative },
                    "last_token_usage": {
                        "input_tokens": input,
                        "cached_input_tokens": cached,
                        "output_tokens": output,
                        "reasoning_output_tokens": reasoning,
                        "total_tokens": input + output,
                    },
                },
            },
        })
    }

    fn without(mut line: Value, pointer: &str, key: &str) -> Value {
        line.pointer_mut(pointer)
            .and_then(Value::as_object_mut)
            .and_then(|o| o.remove(key))
            .expect("key to remove");
        line
    }

    fn parse(agent: AgentKind, line: &Value) -> Option<Response> {
        parse_line(agent, "/logs/a.jsonl", &line.to_string())
    }

    #[test]
    fn fr_usage_002_claude_adds_input_cache_write_and_output_without_cache_read() {
        // 2 + 1,000 + 500 = 1,502
        assert_eq!(
            parse(AgentKind::Claude, &claude_example()),
            Some(Response {
                id: "msg_1".into(),
                at_ms: AT_MS,
                tokens: 1_502,
            })
        );
    }

    #[test]
    fn fr_usage_002_codex_removes_cached_input_and_does_not_add_reasoning() {
        // (5,000 - 4,000) + 300 = 1,300
        assert_eq!(
            parse(AgentKind::Codex, &codex(5_000, 4_000, 300, 100, 77_000)),
            Some(Response {
                id: "/logs/a.jsonl:77000".into(),
                at_ms: AT_MS,
                tokens: 1_300,
            })
        );
    }

    #[test]
    fn fr_usage_002_claude_missing_items_count_as_zero() {
        let line = claude(json!({ "output_tokens": 500 }));
        assert_eq!(parse(AgentKind::Claude, &line).map(|r| r.tokens), Some(500));
    }

    #[test]
    fn fr_usage_002_codex_input_never_goes_negative() {
        // 캐시에서 읽은 양이 입력보다 크면 입력은 0이고 출력 300만 남는다
        let line = codex(100, 4_000, 300, 0, 5_000);
        assert_eq!(parse(AgentKind::Codex, &line).map(|r| r.tokens), Some(300));
    }

    #[test]
    fn fr_usage_003_claude_id_is_the_same_in_every_file() {
        let line = claude_example().to_string();
        let a = parse_line(AgentKind::Claude, "/logs/a.jsonl", &line);
        assert!(a.is_some());
        assert_eq!(a, parse_line(AgentKind::Claude, "/logs/b.jsonl", &line));
    }

    #[test]
    fn fr_usage_003_codex_id_changes_with_the_cumulative_total() {
        let id = |cumulative| {
            parse(AgentKind::Codex, &codex(10, 0, 5, 0, cumulative))
                .expect("response")
                .id
        };
        assert_eq!(id(1_000), id(1_000));
        assert_ne!(id(1_000), id(1_015));
    }

    #[test]
    fn fr_usage_006_claude_lines_without_usage_are_skipped() {
        let mut user = claude_example();
        user["type"] = json!("user");
        let lines = [
            user,
            without(claude_example(), "/message", "id"),
            without(claude_example(), "/message", "usage"),
            without(claude_example(), "", "timestamp"),
        ];
        for line in lines {
            assert_eq!(parse(AgentKind::Claude, &line), None, "{line}");
        }
    }

    #[test]
    fn fr_usage_006_codex_lines_without_usage_are_skipped() {
        let mut no_info = codex(10, 0, 5, 0, 15);
        no_info["payload"]["info"] = Value::Null;
        let mut other = codex(10, 0, 5, 0, 15);
        other["payload"]["type"] = json!("agent_message");
        for line in [no_info, other] {
            assert_eq!(parse(AgentKind::Codex, &line), None, "{line}");
        }
    }

    #[test]
    fn fr_usage_006_unreadable_lines_are_skipped() {
        let cut = claude_example().to_string();
        for agent in AgentKind::ALL {
            for line in ["", "not json", "[]", "null", &cut[..cut.len() - 5]] {
                assert_eq!(parse_line(agent, "/logs/a.jsonl", line), None, "{line}");
            }
        }
    }

    proptest! {
        #[test]
        fn fr_usage_006_any_text_is_handled_without_panic(line in ".*") {
            for agent in AgentKind::ALL {
                prop_assert!(
                    parse_line(agent, "/logs/a.jsonl", &line).is_none()
                        || may_hold_usage(agent, &line)
                );
            }
        }

        #[test]
        fn fr_usage_002_every_parsed_line_passes_the_filter(
            input in 0u64..1_000_000,
            cached in 0u64..1_000_000,
            output in 0u64..1_000_000,
            spaced in any::<bool>(),
        ) {
            let lines = [
                (AgentKind::Claude, claude(json!({
                    "input_tokens": input,
                    "cache_read_input_tokens": cached,
                    "output_tokens": output,
                }))),
                (AgentKind::Codex, codex(input, cached, output, 0, input + output)),
            ];
            for (agent, line) in lines {
                // 값에 콜론이 든 timestamp는 따옴표 뒤가 아니라서 바뀌지 않는다
                let text = if spaced {
                    line.to_string().replace("\":", "\": ")
                } else {
                    line.to_string()
                };
                prop_assert!(parse_line(agent, "/logs/a.jsonl", &text).is_some());
                prop_assert!(may_hold_usage(agent, &text));
            }
        }
    }
}
