use crate::hook::domain::model::HookEvent;

/// 응답 뒤에 오는 이벤트. 세션 시작과 질문 제출 때는 셀 응답이 없고 새 세션의 기록 파일이 아직 없을 수 있다.
const AFTER_RESPONSE: [&str; 6] = [
    "PostToolUse",
    "PostToolUseFailure",
    "Stop",
    "StopFailure",
    "SubagentStop",
    "SessionEnd",
];

/// 이벤트 하나로 읽을 기록.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    /// 읽을 파일 경로(1개 이상).
    Files(Vec<String>),
    /// 경로를 모른다. 값은 세션 ID(없으면 빈 문자열)다.
    Unknown(String),
}

/// 응답 뒤에 오는 이벤트(PostToolUse, PostToolUseFailure, Stop, StopFailure, SubagentStop, SessionEnd)면 읽을 기록.
/// 그 밖의 이벤트는 None이다.
///
/// payload의 `transcript_path`와 `agent_transcript_path` 가운데 비어 있지 않은 문자열을 모은다.
/// 하나도 없으면 `known`(그 세션에서 앞서 받은 경로)을 쓰고, 그것도 없으면 `Unknown`이다.
pub fn source_of(event: &HookEvent, known: Option<&str>) -> Option<Source> {
    if !AFTER_RESPONSE.contains(&event.event.as_str()) {
        return None;
    }
    let given: Vec<String> = ["transcript_path", "agent_transcript_path"]
        .into_iter()
        .filter_map(|key| path_in(event, key))
        .map(str::to_owned)
        .collect();
    if !given.is_empty() {
        return Some(Source::Files(given));
    }
    Some(match known {
        Some(path) => Source::Files(vec![path.to_owned()]),
        None => Source::Unknown(event.session_id.clone().unwrap_or_default()),
    })
}

/// 이벤트에 담긴 메인 대화 기록 경로. 없거나 비어 있으면 None이다.
pub fn transcript_path(event: &HookEvent) -> Option<&str> {
    path_in(event, "transcript_path")
}

fn path_in<'a>(event: &'a HookEvent, key: &str) -> Option<&'a str> {
    event
        .payload
        .as_ref()?
        .get(key)?
        .as_str()
        .filter(|path| !path.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::domain::model::AgentKind;
    use serde_json::{json, Value};

    const AFTER_RESPONSE: [&str; 6] = [
        "PostToolUse",
        "PostToolUseFailure",
        "Stop",
        "StopFailure",
        "SubagentStop",
        "SessionEnd",
    ];

    fn event(name: &str, session_id: Option<&str>, payload: Option<Value>) -> HookEvent {
        HookEvent {
            agent: AgentKind::Claude,
            event: name.into(),
            received_at: 1_700_000_000_000,
            session_id: session_id.map(str::to_owned),
            tool_name: None,
            tool_use_id: None,
            is_error: None,
            cwd: None,
            agent_id: None,
            truncated: payload.is_none(),
            payload,
        }
    }

    fn files(paths: &[&str]) -> Option<Source> {
        Some(Source::Files(
            paths.iter().map(|p| (*p).to_owned()).collect(),
        ))
    }

    #[test]
    fn fr_usage_001_events_after_a_response_give_the_transcript() {
        for name in AFTER_RESPONSE {
            let e = event(name, Some("s1"), Some(json!({ "transcript_path": "/a" })));
            assert_eq!(source_of(&e, None), files(&["/a"]), "{name}");
        }
    }

    #[test]
    fn fr_usage_001_other_events_give_nothing() {
        for name in [
            "SessionStart",
            "UserPromptSubmit",
            "PreToolUse",
            "PermissionRequest",
            "SubagentStart",
        ] {
            let e = event(name, Some("s1"), Some(json!({ "transcript_path": "/a" })));
            assert_eq!(source_of(&e, Some("/a")), None, "{name}");
        }
    }

    #[test]
    fn fr_usage_005_subagent_transcript_is_read_too() {
        let e = event(
            "SubagentStop",
            Some("s1"),
            Some(json!({ "transcript_path": "/main", "agent_transcript_path": "/sub" })),
        );
        let Some(Source::Files(mut paths)) = source_of(&e, None) else {
            panic!("expected files");
        };
        paths.sort();
        assert_eq!(paths, ["/main", "/sub"]);
    }

    #[test]
    fn fr_usage_005_payload_path_is_used_before_the_known_one() {
        let e = event(
            "SubagentStop",
            Some("s1"),
            Some(json!({ "transcript_path": null, "agent_transcript_path": "/sub" })),
        );
        assert_eq!(source_of(&e, Some("/known")), files(&["/sub"]));
    }

    #[test]
    fn fr_usage_006_known_path_is_used_when_the_event_has_none() {
        let empty = json!({ "transcript_path": "", "agent_transcript_path": null });
        for payload in [None, Some(json!({})), Some(empty)] {
            let e = event("Stop", Some("s1"), payload);
            assert_eq!(source_of(&e, Some("/known")), files(&["/known"]), "{e:?}");
        }
    }

    #[test]
    fn fr_usage_006_session_without_any_path_is_unknown() {
        for payload in [
            None,
            Some(json!({})),
            Some(json!({ "transcript_path": null })),
            Some(json!({ "transcript_path": "" })),
            Some(json!({ "transcript_path": 3 })),
        ] {
            let e = event("Stop", Some("s1"), payload.clone());
            assert_eq!(source_of(&e, None), Some(Source::Unknown("s1".into())));
            let e = event("Stop", None, payload);
            assert_eq!(source_of(&e, None), Some(Source::Unknown(String::new())));
        }
    }
}
