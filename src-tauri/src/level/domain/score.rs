use crate::hook::domain::model::HookEvent;

/// 경험치 1점의 단위 수. 1단위는 0.05점이다.
pub const UNITS_PER_POINT: u64 = 20;
/// 질문 하나의 경험치. 경험치 1단위는 0.05점이라 0.5점이다.
pub const QUESTION_UNITS: u64 = 10;
/// 성공한 도구 사용 하나의 경험치(0.05점).
pub const TOOL_UNITS: u64 = 1;
/// 파일을 고치는 도구 사용 하나의 경험치(0.2점).
pub const EDIT_UNITS: u64 = 4;
/// 파일을 고치는 도구 이름. Claude Code의 Edit, Write, MultiEdit, NotebookEdit와 Codex의 apply_patch다.
pub const EDIT_TOOLS: [&str; 5] = ["Edit", "Write", "MultiEdit", "NotebookEdit", "apply_patch"];

/// 훅 이벤트 하나의 경험치(단위).
///
/// - `UserPromptSubmit`은 `QUESTION_UNITS`다. 프롬프트 내용은 보지 않는다.
/// - `PostToolUse`는 `agent_id`가 있거나(서브에이전트나 에이전트 팀의 팀원) `is_error`가 `Some(true)`면 0,
///   `tool_name`이 `EDIT_TOOLS`에 있으면 `EDIT_UNITS`, 그 밖에는 `TOOL_UNITS`다.
/// - 그 밖의 이벤트는 0이다.
pub fn units_for(event: &HookEvent) -> u64 {
    match event.event.as_str() {
        "UserPromptSubmit" => QUESTION_UNITS,
        "PostToolUse" => tool_units(event),
        _ => 0,
    }
}

/// 성공한 도구 사용 하나의 경험치. 메인 에이전트가 아니거나 실패했으면 0이다.
fn tool_units(event: &HookEvent) -> u64 {
    if event.agent_id.is_some() || event.is_error == Some(true) {
        return 0;
    }
    match event.tool_name.as_deref() {
        Some(name) if EDIT_TOOLS.contains(&name) => EDIT_UNITS,
        _ => TOOL_UNITS,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::domain::model::AgentKind;
    use serde_json::json;

    fn event(agent: AgentKind, name: &str) -> HookEvent {
        HookEvent {
            agent,
            event: name.into(),
            received_at: 1_700_000_000_000,
            session_id: None,
            tool_name: None,
            tool_use_id: None,
            is_error: None,
            cwd: None,
            agent_id: None,
            payload: None,
            truncated: false,
        }
    }

    fn prompt(text: &str) -> HookEvent {
        HookEvent {
            payload: Some(json!({ "hook_event_name": "UserPromptSubmit", "prompt": text })),
            ..event(AgentKind::Claude, "UserPromptSubmit")
        }
    }

    fn tool(agent: AgentKind, name: &str) -> HookEvent {
        HookEvent {
            tool_name: Some(name.into()),
            is_error: Some(false),
            ..event(agent, "PostToolUse")
        }
    }

    #[test]
    fn fr_level_001_question_is_half_point() {
        assert_eq!(units_for(&prompt("이 함수 설명해 줘")), 10);
        assert_eq!(units_for(&event(AgentKind::Codex, "UserPromptSubmit")), 10);
    }

    #[test]
    fn fr_level_001_slash_command_counts_as_question() {
        assert_eq!(units_for(&prompt("/commit")), 10);
    }

    #[test]
    fn fr_level_001_events_without_xp() {
        for name in [
            "SessionStart",
            "SessionEnd",
            "PermissionRequest",
            "Stop",
            "PreToolUse",
            "UserPromptExpansion",
        ] {
            assert_eq!(units_for(&event(AgentKind::Claude, name)), 0, "{name}");
            assert_eq!(units_for(&event(AgentKind::Codex, name)), 0, "{name}");
        }
    }

    #[test]
    fn fr_level_006_successful_tool_is_point_zero_five() {
        assert_eq!(units_for(&tool(AgentKind::Claude, "Bash")), 1);
        assert_eq!(units_for(&tool(AgentKind::Claude, "Read")), 1);
        assert_eq!(units_for(&tool(AgentKind::Codex, "Bash")), 1);
    }

    #[test]
    fn fr_level_006_edit_tools_are_point_two() {
        for name in ["Edit", "Write", "MultiEdit", "NotebookEdit"] {
            assert_eq!(units_for(&tool(AgentKind::Claude, name)), 4, "{name}");
        }
        assert_eq!(units_for(&tool(AgentKind::Codex, "apply_patch")), 4);
    }

    #[test]
    fn fr_level_006_question_with_many_tools_is_point_nine() {
        let events = [
            prompt("고쳐 줘"),
            tool(AgentKind::Claude, "Bash"),
            tool(AgentKind::Claude, "Bash"),
            tool(AgentKind::Claude, "Bash"),
            tool(AgentKind::Claude, "Bash"),
            tool(AgentKind::Claude, "Edit"),
        ];
        let total: u64 = events.iter().map(units_for).sum();
        assert_eq!(total, 18);
    }

    #[test]
    fn fr_level_006_same_file_edited_three_times_is_point_six() {
        let edit = HookEvent {
            tool_use_id: Some("toolu_1".into()),
            payload: Some(json!({ "tool_input": { "file_path": "/p/a.rs" } })),
            ..tool(AgentKind::Claude, "Edit")
        };
        let total: u64 = std::iter::repeat_n(&edit, 3).map(units_for).sum();
        assert_eq!(total, 12);
    }

    #[test]
    fn fr_level_006_failure_event_is_zero() {
        let failed = HookEvent {
            tool_name: Some("Bash".into()),
            is_error: Some(true),
            ..event(AgentKind::Claude, "PostToolUseFailure")
        };
        assert_eq!(units_for(&failed), 0);
        let failed_edit = HookEvent {
            tool_name: Some("Edit".into()),
            ..failed
        };
        assert_eq!(units_for(&failed_edit), 0);
    }

    #[test]
    fn fr_level_006_subagent_tools_are_zero() {
        let by_subagent = |name: &str| HookEvent {
            agent_id: Some("agent-abc".into()),
            ..tool(AgentKind::Claude, name)
        };
        let events: Vec<HookEvent> = std::iter::repeat_n(by_subagent("Bash"), 10)
            .chain(std::iter::repeat_n(by_subagent("Edit"), 2))
            .collect();
        let total: u64 = events.iter().map(units_for).sum();
        assert_eq!(total, 0);
    }

    #[test]
    fn fr_level_006_teammate_edit_is_zero() {
        let by_teammate = HookEvent {
            agent_id: Some("teammate-1".into()),
            ..tool(AgentKind::Claude, "Edit")
        };
        assert_eq!(units_for(&by_teammate), 0);
    }

    #[test]
    fn fr_level_006_error_flag_in_tool_response_is_zero() {
        let flagged = HookEvent {
            is_error: Some(true),
            ..tool(AgentKind::Codex, "Bash")
        };
        assert_eq!(units_for(&flagged), 0);
        let flagged_patch = HookEvent {
            is_error: Some(true),
            ..tool(AgentKind::Codex, "apply_patch")
        };
        assert_eq!(units_for(&flagged_patch), 0);
    }

    #[test]
    fn fr_level_006_tool_without_agent_info_counts_as_main() {
        let unknown = HookEvent {
            is_error: None,
            agent_id: None,
            ..tool(AgentKind::Claude, "Bash")
        };
        assert_eq!(units_for(&unknown), 1);
    }

    #[test]
    fn fr_level_006_nonzero_exit_without_error_flag_counts() {
        let exited_1 = HookEvent {
            is_error: None,
            payload: Some(json!({
                "hook_event_name": "PostToolUse",
                "tool_name": "Bash",
                "tool_response": { "exit_code": 1, "stderr": "error: failed" }
            })),
            ..tool(AgentKind::Codex, "Bash")
        };
        assert_eq!(units_for(&exited_1), 1);
    }

    #[test]
    fn fr_level_006_tool_without_name_is_plain_tool() {
        let unnamed = HookEvent {
            tool_name: None,
            ..tool(AgentKind::Claude, "Bash")
        };
        assert_eq!(units_for(&unnamed), 1);
    }
}
