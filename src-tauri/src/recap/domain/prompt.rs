use super::model::RecapSessionRef;
use super::transcript::{ToolTrouble, Turn};

/// 프롬프트에 넣는 전체 글자 수 상한(FR-RECAP-004).
pub const PROMPT_BUDGET: usize = 20_000;
/// 턴마다 답변 글자 수 상한.
pub const ANSWER_LIMIT: usize = 400;
/// 턴마다 질문 글자 수 상한. 붙여 넣은 긴 질문이 예산을 다 쓰지 않게 한다.
pub const QUESTION_LIMIT: usize = 400;

/// 요약에 넣을 세션 하나와 뽑은 대화.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionInput {
    pub session: RecapSessionRef,
    pub turns: Vec<Turn>,
}

/// 요약 지시문. 응답은 JSON 하나만 받는다.
const INSTRUCTION: &str = r#"너는 짧은 하루 정리 영상의 대본 작가야.
밝고 친근한 인도 테크 유튜버 진행자가 개발자가 오늘 AI 코딩 에이전트와 한 작업을 세션별로 소개하는 영상이야.

아래는 세션별 대화를 줄인 것이야. "[질문]"은 개발자의 질문, "[답변]"은 에이전트의 답변, "[막힘]"은 실패하거나 거부된 도구 실행이야.
세션마다 다음을 한국어로 써.
- workType: 작업 유형. 버그 수정, 기능 개발, 리팩터링, 문서 작성, 설정, 조사 같은 짧은 말(8자 이내)
- done: 그 세션에서 한 일 2줄
- difficulty: 어려웠던 점 1줄. 막힌 곳이 없었으면 "막힌 곳 없이 진행했어요"
자막은 유튜버처럼 밝은 존댓말(해요체)로 쓰고, 한 줄은 35자 이내로 써.
실제 사람 이름, 실제 회사나 브랜드 이름은 쓰지 마. 비밀번호, 토큰, 파일 내용은 넣지 마.
도구는 쓰지 말고 아래 JSON 하나만 답해. id는 세션 머리글의 세션 ID 그대로야. 다른 말은 붙이지 마.
{"sessions":[{"id":"...","workType":"...","done":["...","..."],"difficulty":"..."}]}

"#;

/// 세션별 대화로 요약 프롬프트를 만든다. 세션마다 `## 세션 <id> (폴더 <folder>, 질문 <n>개)` 아래에
/// 턴마다 `[질문]`, `[답변]`(ANSWER_LIMIT자), `[막힘] <도구> 실패|거부` 줄을 쓴다.
/// 턴 줄의 합이 `budget`을 넘으면 모든 세션을 통틀어 `at`이 가장 이른 턴부터 뺀다. 턴이 모두 빠진 세션도 머리글은 남긴다.
pub fn build_prompt(inputs: &[SessionInput], budget: usize) -> String {
    // (세션 위치, 턴 위치, 시각, 줄) 목록에서 최근 턴부터 예산 안에서 고른다
    let mut blocks: Vec<(usize, usize, &str, String)> = inputs
        .iter()
        .enumerate()
        .flat_map(|(s, input)| {
            input
                .turns
                .iter()
                .enumerate()
                .map(move |(t, turn)| (s, t, turn.at.as_str(), turn_lines(turn)))
        })
        .collect();
    blocks.sort_by(|a, b| b.2.cmp(a.2));
    let mut used = 0;
    let kept: Vec<(usize, usize, String)> = blocks
        .into_iter()
        .take_while(|(_, _, _, lines)| {
            used += lines.chars().count();
            used <= budget
        })
        .map(|(s, t, _, lines)| (s, t, lines))
        .collect();

    let body: String = inputs
        .iter()
        .enumerate()
        .map(|(s, input)| {
            let mut turns: Vec<&(usize, usize, String)> =
                kept.iter().filter(|(ks, _, _)| *ks == s).collect();
            turns.sort_by_key(|(_, t, _)| *t);
            let session = &input.session;
            let header = format!(
                "## 세션 {} (폴더 {}, 질문 {}개)\n",
                session.session_id,
                session.folder.as_deref().unwrap_or("-"),
                session.questions
            );
            header
                + &turns
                    .iter()
                    .map(|(_, _, lines)| lines.as_str())
                    .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("\n");
    format!("{INSTRUCTION}{body}")
}

/// 턴 하나의 줄. 질문과 답변은 상한에서 자르고, 도구 문제는 도구 이름과 실패·거부만 쓴다.
fn turn_lines(turn: &Turn) -> String {
    let mut lines = format!(
        "[질문] {}\n",
        truncate(&one_line(&turn.question), QUESTION_LIMIT)
    );
    let answer = one_line(&turn.answer);
    if !answer.is_empty() {
        lines += &format!("[답변] {}\n", truncate(&answer, ANSWER_LIMIT));
    }
    for trouble in &turn.troubles {
        lines += &match trouble {
            ToolTrouble::Failed { tool } => format!("[막힘] {tool} 실패\n"),
            ToolTrouble::Denied { tool } => format!("[막힘] {tool} 거부\n"),
        };
    }
    lines
}

/// 연속한 공백과 줄바꿈을 공백 하나로 바꾸고 앞뒤 공백을 지운다.
fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// 글자 단위로 `limit`자까지 자른다. 잘랐으면 끝에 `…`를 붙인다.
pub fn truncate(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_owned();
    }
    let mut cut: String = text.chars().take(limit).collect();
    cut.push('…');
    cut
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::domain::model::AgentKind;
    use crate::recap::domain::transcript::ToolTrouble;
    use proptest::prelude::*;

    fn session(id: &str, folder: &str, questions: u32) -> RecapSessionRef {
        RecapSessionRef {
            agent: AgentKind::Claude,
            session_id: id.to_owned(),
            transcript_path: Some(format!("/t/{id}.jsonl")),
            folder: Some(folder.to_owned()),
            questions,
        }
    }

    fn turn(at: &str, question: &str, answer: &str, troubles: Vec<ToolTrouble>) -> Turn {
        Turn {
            at: at.to_owned(),
            question: question.to_owned(),
            answer: answer.to_owned(),
            troubles,
        }
    }

    /// 분 단위로 다른 timestamp. 사전순과 시간순이 같다.
    fn at(minute: usize) -> String {
        format!(
            "2026-12-02T{:02}:{:02}:00.000Z",
            9 + minute / 60,
            minute % 60
        )
    }

    fn longest_run(text: &str, c: char) -> usize {
        text.chars()
            .fold((0, 0), |(best, run), x| {
                let run = if x == c { run + 1 } else { 0 };
                (best.max(run), run)
            })
            .0
    }

    #[test]
    fn fr_recap_004_writes_session_header_and_turn_lines() {
        let inputs = [SessionInput {
            session: session("abc", "namaste-world", 2),
            turns: vec![turn(
                &at(0),
                "창 위치가 이상해",
                "배율을 반영했어요",
                vec![
                    ToolTrouble::Failed {
                        tool: "Bash".to_owned(),
                    },
                    ToolTrouble::Denied {
                        tool: "Edit".to_owned(),
                    },
                ],
            )],
        }];
        let prompt = build_prompt(&inputs, PROMPT_BUDGET);
        assert!(prompt.contains("## 세션 abc (폴더 namaste-world, 질문 2개)"));
        assert!(prompt.contains("[질문]"));
        assert!(prompt.contains("창 위치가 이상해"));
        assert!(prompt.contains("[답변]"));
        assert!(prompt.contains("배율을 반영했어요"));
        assert!(prompt.contains("[막힘] Bash 실패"));
        assert!(prompt.contains("[막힘] Edit 거부"));
    }

    #[test]
    fn fr_recap_004_each_session_gets_its_own_header() {
        let inputs = [
            SessionInput {
                session: session("s1", "app", 3),
                turns: vec![turn(&at(0), "앱 질문", "앱 답", vec![])],
            },
            SessionInput {
                session: session("s2", "app", 1),
                turns: vec![turn(&at(1), "다른 질문", "다른 답", vec![])],
            },
        ];
        let prompt = build_prompt(&inputs, PROMPT_BUDGET);
        assert!(prompt.contains("## 세션 s1 (폴더 app, 질문 3개)"));
        assert!(prompt.contains("## 세션 s2 (폴더 app, 질문 1개)"));
    }

    #[test]
    fn fr_recap_004_answer_is_cut_to_400_chars() {
        let answer = "가".repeat(1000);
        let inputs = [SessionInput {
            session: session("s1", "app", 1),
            turns: vec![turn(&at(0), "질문", &answer, vec![])],
        }];
        let prompt = build_prompt(&inputs, PROMPT_BUDGET);
        assert_eq!(longest_run(&prompt, '가'), ANSWER_LIMIT);
    }

    #[test]
    fn fr_recap_004_question_is_cut_to_question_limit() {
        let question = "나".repeat(1000);
        let inputs = [SessionInput {
            session: session("s1", "app", 1),
            turns: vec![turn(&at(0), &question, "답", vec![])],
        }];
        let prompt = build_prompt(&inputs, PROMPT_BUDGET);
        assert_eq!(longest_run(&prompt, '나'), QUESTION_LIMIT);
    }

    #[test]
    fn fr_recap_004_long_content_keeps_only_recent_turns_within_budget() {
        // 턴마다 질문 약 10자, 답변 390자. 75턴이면 약 30,000자다
        let turns: Vec<Turn> = (0..75)
            .map(|i| turn(&at(i), &format!("Q{i:04}#"), &"다".repeat(390), vec![]))
            .collect();
        let inputs = [SessionInput {
            session: session("s1", "app", 75),
            turns,
        }];
        let prompt = build_prompt(&inputs, PROMPT_BUDGET);
        let kept: Vec<usize> = (0..75)
            .filter(|i| prompt.contains(&format!("Q{i:04}#")))
            .collect();
        assert!(kept.contains(&74), "가장 최근 턴은 남는다");
        assert!(!kept.contains(&0), "가장 오래된 턴은 빠진다");
        assert_eq!(
            kept,
            (kept[0]..75).collect::<Vec<_>>(),
            "남는 턴은 최근 것부터 이어진다"
        );
        assert!(kept.len() * 396 <= PROMPT_BUDGET);
        assert!(longest_run(&prompt, '다') <= ANSWER_LIMIT);
    }

    #[test]
    fn fr_recap_004_budget_drops_earliest_turns_across_sessions_but_keeps_headers() {
        let old = SessionInput {
            session: session("old", "legacy", 2),
            turns: vec![
                turn(&at(0), "OLD_A", &"라".repeat(300), vec![]),
                turn(&at(1), "OLD_B", &"라".repeat(300), vec![]),
            ],
        };
        let new = SessionInput {
            session: session("new", "app", 2),
            turns: vec![
                turn(&at(2), "NEW_A", &"마".repeat(300), vec![]),
                turn(&at(3), "NEW_B", &"마".repeat(300), vec![]),
            ],
        };
        // 예산은 턴 두 개 남짓만 담는다
        let prompt = build_prompt(&[old, new], 700);
        assert!(!prompt.contains("OLD_A"));
        assert!(!prompt.contains("OLD_B"));
        assert!(prompt.contains("NEW_A"));
        assert!(prompt.contains("NEW_B"));
        assert!(prompt.contains("## 세션 old (폴더 legacy, 질문 2개)"));
        assert!(prompt.contains("## 세션 new (폴더 app, 질문 2개)"));
    }

    #[test]
    fn fr_recap_004_budget_constant_is_20000() {
        assert_eq!(PROMPT_BUDGET, 20_000);
        assert_eq!(ANSWER_LIMIT, 400);
    }

    proptest! {
        #[test]
        fn fr_recap_004_no_answer_exceeds_limit(lengths in prop::collection::vec(0usize..1200, 1..8)) {
            let turns: Vec<Turn> = lengths
                .iter()
                .enumerate()
                .map(|(i, n)| turn(&at(i), &format!("Q{i}"), &"바".repeat(*n), vec![]))
                .collect();
            let inputs = [SessionInput { session: session("s", "app", 1), turns }];
            let prompt = build_prompt(&inputs, PROMPT_BUDGET);
            prop_assert!(longest_run(&prompt, '바') <= ANSWER_LIMIT);
        }
    }
}
