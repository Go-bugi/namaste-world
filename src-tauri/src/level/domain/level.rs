use super::score::units_for;
use crate::hook::domain::model::HookEvent;
use serde::Serialize;
use ts_rs::TS;

/// Lv2~Lv5가 되는 누적 경험치(단위). 80점, 500점, 2,000점, 7,700점이다.
pub const THRESHOLDS: [u64; 4] = [1_600, 10_000, 40_000, 154_000];

/// 화면에 보여 줄 레벨. `level_status` 명령의 반환값이자 `level-changed` 이벤트의 payload다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LevelStatus {
    /// 1~5.
    pub level: u8,
}

/// 누적 경험치(단위)의 레벨. 1~5이고 `THRESHOLDS`의 마지막 값 이상은 모두 5다.
pub fn level_of(xp_units: u64) -> u8 {
    let reached = THRESHOLDS.iter().filter(|t| xp_units >= **t).count();
    // THRESHOLDS가 4개라 reached는 0~4다
    1 + reached as u8
}

/// 이벤트 하나를 반영한 누적 경험치와, 레벨이 바뀌었으면 새 레벨.
/// 경험치가 0인 이벤트는 `(xp_units, None)`이다. 더하기는 넘치지 않는다.
pub fn apply(xp_units: u64, event: &HookEvent) -> (u64, Option<LevelStatus>) {
    let next = xp_units.saturating_add(units_for(event));
    let level = level_of(next);
    let changed = (level != level_of(xp_units)).then_some(LevelStatus { level });
    (next, changed)
}

/// 시작 설정 창이 열려 있으면(`onboarding_open`) 이벤트를 반영하지 않고 `(xp_units, None)`,
/// 아니면 `apply`와 같다.
pub fn apply_unless_onboarding(
    onboarding_open: bool,
    xp_units: u64,
    event: &HookEvent,
) -> (u64, Option<LevelStatus>) {
    if onboarding_open {
        return (xp_units, None);
    }
    apply(xp_units, event)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::domain::model::AgentKind;
    use proptest::prelude::*;

    fn event(name: &str, tool: Option<&str>) -> HookEvent {
        HookEvent {
            agent: AgentKind::Claude,
            event: name.into(),
            received_at: 1_700_000_000_000,
            session_id: None,
            tool_name: tool.map(str::to_owned),
            tool_use_id: None,
            is_error: tool.map(|_| false),
            cwd: None,
            agent_id: None,
            payload: None,
            truncated: false,
        }
    }

    fn question() -> HookEvent {
        event("UserPromptSubmit", None)
    }

    #[test]
    fn fr_level_003_thresholds() {
        assert_eq!(level_of(0), 1);
        assert_eq!(level_of(1_599), 1);
        assert_eq!(level_of(1_600), 2);
        assert_eq!(level_of(9_999), 2);
        assert_eq!(level_of(10_000), 3);
        assert_eq!(level_of(39_999), 3);
        assert_eq!(level_of(40_000), 4);
        assert_eq!(level_of(153_999), 4);
        assert_eq!(level_of(154_000), 5);
    }

    #[test]
    fn fr_level_003_boundary_499_95_is_lv2_and_500_is_lv3() {
        // 499.95점 = 9,999단위, 500점 = 10,000단위
        assert_eq!(level_of(9_999), 2);
        assert_eq!(level_of(10_000), 3);
    }

    #[test]
    fn fr_level_003_stays_lv5_after_max() {
        assert_eq!(level_of(154_000), 5);
        assert_eq!(level_of(400_000), 5);
        assert_eq!(level_of(u64::MAX), 5);
    }

    #[test]
    fn fr_level_003_xp_keeps_growing_after_lv5() {
        let (xp, changed) = apply(154_000, &question());
        assert_eq!(xp, 154_010);
        assert_eq!(changed, None);
        assert_eq!(level_of(xp), 5);
    }

    #[test]
    fn fr_level_001_zero_xp_event_changes_nothing() {
        for name in ["SessionStart", "PermissionRequest", "Stop"] {
            assert_eq!(apply(1_234, &event(name, None)), (1_234, None), "{name}");
        }
    }

    #[test]
    fn fr_level_001_question_adds_half_point_without_level_change() {
        assert_eq!(apply(0, &question()), (10, None));
    }

    #[test]
    fn fr_level_001_three_hundred_questions_then_one_more() {
        let after_300 = (0..300).fold(0, |xp, _| apply(xp, &question()).0);
        assert_eq!(after_300, 3_000);
        assert_eq!(apply(after_300, &question()).0, 3_010);
    }

    #[test]
    fn fr_level_005_question_at_79_5_raises_to_lv2() {
        // 79.5점 = 1,590단위
        assert_eq!(level_of(1_590), 1);
        assert_eq!(
            apply(1_590, &question()),
            (1_600, Some(LevelStatus { level: 2 }))
        );
    }

    #[test]
    fn fr_level_003_apply_does_not_overflow() {
        assert_eq!(apply(u64::MAX, &question()), (u64::MAX, None));
        assert_eq!(apply(u64::MAX - 3, &question()), (u64::MAX, None));
    }

    #[test]
    fn sc_level_001_heavy_user_reaches_lv5_on_day_45() {
        let day: Vec<HookEvent> = std::iter::repeat_n(question(), 200)
            .chain(std::iter::repeat_n(event("PostToolUse", Some("Bash")), 912))
            .chain(std::iter::repeat_n(event("PostToolUse", Some("Edit")), 128))
            .collect();
        let mut xp = 0;
        for d in 1..=44 {
            for e in &day {
                let (next, changed) = apply(xp, e);
                assert_ne!(changed, Some(LevelStatus { level: 5 }), "day {d}");
                xp = next;
            }
            assert!(level_of(xp) < 5, "day {d}");
        }
        assert_eq!(level_of(xp), 4);
        let mut reached = None;
        for e in &day {
            let (next, changed) = apply(xp, e);
            if changed.is_some() {
                reached = changed;
            }
            xp = next;
        }
        assert_eq!(reached, Some(LevelStatus { level: 5 }));
        assert_eq!(level_of(xp), 5);
    }

    fn any_event() -> impl Strategy<Value = HookEvent> {
        (
            prop::sample::select(vec![
                "UserPromptSubmit",
                "PostToolUse",
                "PostToolUseFailure",
                "Stop",
                "SessionStart",
            ]),
            prop::option::of(prop::sample::select(vec!["Bash", "Edit", "apply_patch"])),
            prop::option::of(any::<bool>()),
            prop::option::of("[a-z0-9-]{1,8}"),
        )
            .prop_map(|(name, tool, is_error, agent_id)| HookEvent {
                tool_name: tool.map(str::to_owned),
                is_error,
                agent_id,
                ..event(name, None)
            })
    }

    proptest! {
        #[test]
        fn fr_level_003_level_is_between_1_and_5_and_never_decreases(a in any::<u64>(), b in any::<u64>()) {
            let (lo, hi) = if a <= b { (a, b) } else { (b, a) };
            prop_assert!((1..=5).contains(&level_of(lo)));
            prop_assert!(level_of(lo) <= level_of(hi));
        }

        #[test]
        fn fr_level_003_apply_adds_units_and_reports_only_level_changes(
            xp in 0u64..200_000,
            e in any_event(),
        ) {
            let (next, changed) = apply(xp, &e);
            prop_assert_eq!(next, xp + crate::level::domain::score::units_for(&e));
            if level_of(next) == level_of(xp) {
                prop_assert_eq!(changed, None);
            } else {
                prop_assert_eq!(changed, Some(LevelStatus { level: level_of(next) }));
            }
        }

        #[test]
        fn fr_level_007_onboarding_open_never_changes_xp(
            xp in any::<u64>(),
            e in any_event(),
        ) {
            prop_assert_eq!(apply_unless_onboarding(true, xp, &e), (xp, None));
        }

        #[test]
        fn fr_level_007_onboarding_closed_is_same_as_apply(
            xp in 0u64..200_000,
            e in any_event(),
        ) {
            prop_assert_eq!(apply_unless_onboarding(false, xp, &e), apply(xp, &e));
        }
    }

    #[test]
    fn fr_level_007_question_and_tool_during_onboarding_add_nothing() {
        let (xp, changed) = apply_unless_onboarding(true, 0, &question());
        assert_eq!((xp, changed), (0, None));
        let (xp, changed) = apply_unless_onboarding(true, xp, &event("PostToolUse", Some("Bash")));
        assert_eq!((xp, changed), (0, None));
        let (xp, changed) = apply_unless_onboarding(true, xp, &event("PostToolUse", Some("Edit")));
        assert_eq!((xp, changed), (0, None));
    }

    #[test]
    fn fr_level_007_no_level_up_during_onboarding() {
        // 79.5점 = 1,590단위. 질문 하나면 Lv2가 되는 값이다
        assert_eq!(
            apply_unless_onboarding(true, 1_590, &question()),
            (1_590, None)
        );
    }

    #[test]
    fn fr_level_007_question_after_onboarding_adds_half_point() {
        assert_eq!(apply_unless_onboarding(false, 0, &question()), (10, None));
        assert_eq!(
            apply_unless_onboarding(false, 1_590, &question()),
            (1_600, Some(LevelStatus { level: 2 }))
        );
    }
}
