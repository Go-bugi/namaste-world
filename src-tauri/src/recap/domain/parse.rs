use super::model::{RecapSessionSummary, RecapSummary};
use super::prompt::truncate;
use serde_json::Value;

/// 세션 하나에서 받는 한 일 줄 수(FR-RECAP-011).
pub const DONE_LINES: usize = 2;
/// 작업 유형 최대 글자 수. 모델이 지시보다 길게 써도 화면이 넘치지 않게 자른다.
pub const MAX_WORK_TYPE_CHARS: usize = 12;
/// 자막 한 줄 최대 글자 수.
pub const MAX_LINE_CHARS: usize = 60;
/// 어려웠던 점이 비었을 때 쓰는 문장.
pub const NO_DIFFICULTY: &str = "막힌 곳 없이 진행했어요";

/// `claude -p --output-format json` 출력에서 응답 본문(`result`)을 꺼낸다. 에러 응답이면 None이다.
pub fn claude_result(stdout: &str) -> Option<String> {
    let value: Value = serde_json::from_str(stdout.trim()).ok()?;
    if value.get("is_error").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    value.get("result")?.as_str().map(str::to_owned)
}

/// `claude -p --output-format json`이 에러 응답이면 그 문장(`result`). 로그인 만료처럼 사용자에게 보여 줄 이유가 담긴다.
pub fn claude_error(stdout: &str) -> Option<String> {
    let value: Value = serde_json::from_str(stdout.trim()).ok()?;
    if value.get("is_error").and_then(Value::as_bool) != Some(true) {
        return None;
    }
    value.get("result")?.as_str().map(str::to_owned)
}

/// 응답에서 `{"sessions":[{"id","workType","done":[..],"difficulty"}]}`를 찾아 읽는다.
/// 코드 블록이나 앞뒤 설명이 붙어 있어도 첫 `{`부터 마지막 `}`까지를 본다.
/// - id가 `known_ids`에 없으면 버린다. 같은 id가 두 번이면 앞의 것만 쓴다.
/// - workType이 비면 버린다. done은 빈 줄을 빼고 2줄까지, 한 줄도 없으면 버린다.
/// - difficulty가 비면 `NO_DIFFICULTY`를 쓴다.
/// - 글자 수 상한(작업 유형 `MAX_WORK_TYPE_CHARS`, 줄 `MAX_LINE_CHARS`)을 넘으면 자르고 `…`를 붙인다.
///
/// 남는 세션이 없으면 None.
pub fn summary_from_text(text: &str, known_ids: &[&str]) -> Option<RecapSummary> {
    let start = text.find('{')?;
    let end = text.rfind('}')?;
    if end < start {
        return None;
    }
    let value: Value = serde_json::from_str(&text[start..=end]).ok()?;
    let sessions = value
        .get("sessions")?
        .as_array()?
        .iter()
        .filter_map(|item| session(item, known_ids))
        .fold(Vec::<RecapSessionSummary>::new(), |mut kept, item| {
            // 같은 id가 다시 나오면 앞의 것만 쓴다
            if !kept.iter().any(|k| k.session_id == item.session_id) {
                kept.push(item);
            }
            kept
        });
    (!sessions.is_empty()).then_some(RecapSummary { sessions })
}

/// 세션 하나. 모르는 id, 빈 작업 유형, 한 일이 한 줄도 없으면 None이다.
fn session(value: &Value, known_ids: &[&str]) -> Option<RecapSessionSummary> {
    let id = value.get("id")?.as_str()?;
    if !known_ids.contains(&id) {
        return None;
    }
    let work_type = clean(value.get("workType")?.as_str()?, MAX_WORK_TYPE_CHARS)?;
    let done: Vec<String> = value
        .get("done")?
        .as_array()?
        .iter()
        .filter_map(Value::as_str)
        .filter_map(|line| clean(line, MAX_LINE_CHARS))
        .take(DONE_LINES)
        .collect();
    if done.is_empty() {
        return None;
    }
    let difficulty = value
        .get("difficulty")
        .and_then(Value::as_str)
        .and_then(|line| clean(line, MAX_LINE_CHARS))
        .unwrap_or_else(|| NO_DIFFICULTY.to_owned());
    Some(RecapSessionSummary {
        session_id: id.to_owned(),
        work_type,
        done,
        difficulty,
    })
}

/// 공백을 정리하고 길이를 자른다. 공백만 있으면 None이다.
fn clean(text: &str, limit: usize) -> Option<String> {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    (!text.is_empty()).then(|| truncate(&text, limit))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn claude_result_reads_result_field() {
        let stdout =
            json!({ "type": "result", "is_error": false, "result": "{\"topics\":[]}" }).to_string();
        assert_eq!(claude_result(&stdout).as_deref(), Some("{\"topics\":[]}"));
    }

    #[test]
    fn claude_result_rejects_error_and_garbage() {
        let error = json!({ "is_error": true, "result": "Not logged in" }).to_string();
        assert_eq!(claude_result(&error), None);
        assert_eq!(claude_result("not json"), None);
    }

    #[test]
    fn claude_error_reads_error_result_only() {
        let error = json!({ "is_error": true, "result": "OAuth session expired" }).to_string();
        let ok = json!({ "is_error": false, "result": "{}" }).to_string();
        assert_eq!(
            claude_error(&error).as_deref(),
            Some("OAuth session expired")
        );
        assert_eq!(claude_error(&ok), None);
    }
}

#[cfg(test)]
mod summary_tests {
    use super::*;
    use crate::recap::domain::model::RecapSessionSummary;
    use proptest::prelude::*;
    use serde_json::json;

    fn summary(id: &str, work_type: &str, done: &[&str], difficulty: &str) -> RecapSessionSummary {
        RecapSessionSummary {
            session_id: id.to_owned(),
            work_type: work_type.to_owned(),
            done: done.iter().map(|s| (*s).to_owned()).collect(),
            difficulty: difficulty.to_owned(),
        }
    }

    fn find<'a>(got: &'a RecapSummary, id: &str) -> Option<&'a RecapSessionSummary> {
        got.sessions.iter().find(|s| s.session_id == id)
    }

    #[test]
    fn fr_recap_004_reads_work_type_done_and_difficulty_per_session() {
        let text = json!({ "sessions": [
            { "id": "s1", "workType": "버그 수정", "done": ["창 위치를 고쳤어요", "테스트를 붙였어요"], "difficulty": "배율이 헷갈렸어요" },
            { "id": "s2", "workType": "기능 개발", "done": ["버튼을 만들었어요", "스타일을 다듬었어요"], "difficulty": "상태가 꼬였어요" }
        ]})
        .to_string();
        let got = summary_from_text(&text, &["s1", "s2"]).expect("요약");
        assert_eq!(got.sessions.len(), 2);
        assert_eq!(
            find(&got, "s1"),
            Some(&summary(
                "s1",
                "버그 수정",
                &["창 위치를 고쳤어요", "테스트를 붙였어요"],
                "배율이 헷갈렸어요"
            ))
        );
        assert_eq!(
            find(&got, "s2"),
            Some(&summary(
                "s2",
                "기능 개발",
                &["버튼을 만들었어요", "스타일을 다듬었어요"],
                "상태가 꼬였어요"
            ))
        );
    }

    #[test]
    fn fr_recap_004_reads_json_wrapped_in_code_block_and_prose() {
        let text = "요약이에요.\n```json\n{\"sessions\":[{\"id\":\"s1\",\"workType\":\"문서\",\"done\":[\"README를 고쳤어요\",\"예시를 넣었어요\"],\"difficulty\":\"없음\"}]}\n```\n끝!";
        let got = summary_from_text(text, &["s1"]).expect("요약");
        assert_eq!(got.sessions.len(), 1);
        assert_eq!(got.sessions[0].work_type, "문서");
    }

    #[test]
    fn fr_recap_004_unknown_id_is_dropped() {
        let text = json!({ "sessions": [
            { "id": "ghost", "workType": "기타", "done": ["가", "나"], "difficulty": "다" },
            { "id": "s1", "workType": "기능 개발", "done": ["가", "나"], "difficulty": "다" }
        ]})
        .to_string();
        let got = summary_from_text(&text, &["s1"]).expect("요약");
        let ids: Vec<&str> = got.sessions.iter().map(|s| s.session_id.as_str()).collect();
        assert_eq!(ids, vec!["s1"]);
    }

    #[test]
    fn fr_recap_004_duplicate_id_keeps_first() {
        let text = json!({ "sessions": [
            { "id": "s1", "workType": "첫째", "done": ["가", "나"], "difficulty": "다" },
            { "id": "s1", "workType": "둘째", "done": ["라", "마"], "difficulty": "바" }
        ]})
        .to_string();
        let got = summary_from_text(&text, &["s1"]).expect("요약");
        assert_eq!(got.sessions.len(), 1);
        assert_eq!(got.sessions[0].work_type, "첫째");
    }

    #[test]
    fn fr_recap_004_empty_work_type_is_dropped() {
        let text = json!({ "sessions": [
            { "id": "s1", "workType": "", "done": ["가", "나"], "difficulty": "다" },
            { "id": "s2", "workType": "리팩터링", "done": ["가", "나"], "difficulty": "다" }
        ]})
        .to_string();
        let got = summary_from_text(&text, &["s1", "s2"]).expect("요약");
        let ids: Vec<&str> = got.sessions.iter().map(|s| s.session_id.as_str()).collect();
        assert_eq!(ids, vec!["s2"]);
    }

    #[test]
    fn fr_recap_011_done_keeps_two_non_blank_lines() {
        let text = json!({ "sessions": [
            { "id": "s1", "workType": "기능 개발", "done": ["", "하나", "", "둘", "셋"], "difficulty": "다" }
        ]})
        .to_string();
        let got = summary_from_text(&text, &["s1"]).expect("요약");
        assert_eq!(got.sessions[0].done, vec!["하나", "둘"]);
    }

    #[test]
    fn fr_recap_004_session_without_done_is_dropped() {
        let text = json!({ "sessions": [
            { "id": "s1", "workType": "기능 개발", "done": ["", ""], "difficulty": "다" }
        ]})
        .to_string();
        assert_eq!(summary_from_text(&text, &["s1"]), None);
    }

    #[test]
    fn fr_recap_004_empty_difficulty_becomes_no_difficulty_sentence() {
        let text = json!({ "sessions": [
            { "id": "s1", "workType": "기능 개발", "done": ["가", "나"], "difficulty": "" }
        ]})
        .to_string();
        let got = summary_from_text(&text, &["s1"]).expect("요약");
        assert_eq!(got.sessions[0].difficulty, NO_DIFFICULTY);
        assert_eq!(NO_DIFFICULTY, "막힌 곳 없이 진행했어요");
    }

    #[test]
    fn fr_recap_004_whitespace_only_values_count_as_empty() {
        let text = json!({ "sessions": [
            { "id": "s1", "workType": "   ", "done": ["가", "나"], "difficulty": "다" },
            { "id": "s2", "workType": "문서", "done": ["  ", "하나", "\t", "둘"], "difficulty": "  " },
            { "id": "s3", "workType": "기능 개발", "done": [" ", "\n"], "difficulty": "다" }
        ]})
        .to_string();
        let got = summary_from_text(&text, &["s1", "s2", "s3"]).expect("요약");
        let ids: Vec<&str> = got.sessions.iter().map(|s| s.session_id.as_str()).collect();
        assert_eq!(ids, vec!["s2"]);
        assert_eq!(got.sessions[0].done, vec!["하나", "둘"]);
        assert_eq!(got.sessions[0].difficulty, NO_DIFFICULTY);
    }

    #[test]
    fn fr_recap_004_long_work_type_and_lines_are_cut_with_ellipsis() {
        let long_type = "가".repeat(20);
        let long_line = "나".repeat(80);
        let text = json!({ "sessions": [
            { "id": "s1", "workType": long_type, "done": [long_line, "짧은 줄"], "difficulty": long_line }
        ]})
        .to_string();
        let got = summary_from_text(&text, &["s1"]).expect("요약");
        let s = &got.sessions[0];
        assert_eq!(
            s.work_type,
            format!("{}…", "가".repeat(MAX_WORK_TYPE_CHARS))
        );
        assert_eq!(s.done[0], format!("{}…", "나".repeat(MAX_LINE_CHARS)));
        assert_eq!(s.done[1], "짧은 줄");
        assert_eq!(s.difficulty, format!("{}…", "나".repeat(MAX_LINE_CHARS)));
    }

    #[test]
    fn fr_recap_006_no_usable_session_or_garbage_is_none() {
        assert_eq!(summary_from_text("요약을 못 했어요", &["s1"]), None);
        assert_eq!(summary_from_text("{\"sessions\":[]}", &["s1"]), None);
        assert_eq!(
            summary_from_text(
                "{\"topics\":[{\"title\":\"t\",\"lines\":[\"a\"]}]}",
                &["s1"]
            ),
            None
        );
    }

    proptest! {
        #[test]
        fn fr_recap_011_parsed_sessions_respect_limits(
            work_type in ".{0,30}",
            done in prop::collection::vec(".{0,100}", 0..5),
            difficulty in ".{0,100}",
        ) {
            let text = json!({ "sessions": [
                { "id": "s1", "workType": work_type, "done": done, "difficulty": difficulty }
            ]})
            .to_string();
            if let Some(got) = summary_from_text(&text, &["s1"]) {
                for s in &got.sessions {
                    prop_assert_eq!(s.session_id.as_str(), "s1");
                    prop_assert!(!s.work_type.trim().is_empty());
                    prop_assert!(s.work_type.chars().count() <= MAX_WORK_TYPE_CHARS + 1);
                    prop_assert!(!s.done.is_empty() && s.done.len() <= DONE_LINES);
                    prop_assert!(s.done.iter().all(|l| l.chars().count() <= MAX_LINE_CHARS + 1));
                    prop_assert!(!s.difficulty.trim().is_empty());
                    prop_assert!(s.done.iter().all(|l| !l.trim().is_empty()));
                    prop_assert!(s.difficulty.chars().count() <= MAX_LINE_CHARS + 1);
                }
            }
        }
    }
}
