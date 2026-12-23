use super::ledger::{AgentTotals, Totals};
use chrono::NaiveDate;
use serde_json::{json, Value};

/// 사용량 파일 형식의 버전.
const VERSION: u64 = 1;

/// 사용량 파일 내용을 해석한다. JSON이 아니거나 `version`이 1이 아니거나 숫자나 날짜가 빠졌으면 None이다.
/// `parse_totals(&totals_json(t)) == Some(t)`다.
pub fn parse_totals(text: &str) -> Option<Totals> {
    let value: Value = serde_json::from_str(text).ok()?;
    value
        .get("version")
        .and_then(Value::as_u64)
        .filter(|version| *version == VERSION)?;
    let day = value.get("day")?.as_str()?;
    NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    let agents = value.get("agents")?;
    Some(Totals {
        day: day.to_owned(),
        claude: agent_totals(agents.get("claude")?)?,
        codex: agent_totals(agents.get("codex")?)?,
    })
}

fn agent_totals(value: &Value) -> Option<AgentTotals> {
    Some(AgentTotals {
        today: value.get("today")?.as_u64()?,
        total: value.get("total")?.as_u64()?,
    })
}

/// 파일에 쓸 내용. 에이전트별 숫자와 날짜만 담는다.
pub fn totals_json(totals: &Totals) -> String {
    let agent = |totals: AgentTotals| json!({ "today": totals.today, "total": totals.total });
    json!({
        "version": VERSION,
        "day": totals.day,
        "agents": { "claude": agent(totals.claude), "codex": agent(totals.codex) },
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::super::ledger::AgentTotals;
    use super::*;
    use proptest::prelude::*;
    use serde_json::{json, Value};

    fn example() -> Totals {
        Totals {
            day: "2026-12-23".into(),
            claude: AgentTotals {
                today: 5_000,
                total: 8_000,
            },
            codex: AgentTotals {
                today: 20,
                total: 300,
            },
        }
    }

    fn example_json() -> Value {
        json!({
            "version": 1,
            "day": "2026-12-23",
            "agents": {
                "claude": { "today": 5_000, "total": 8_000 },
                "codex": { "today": 20, "total": 300 },
            },
        })
    }

    #[test]
    fn fr_usage_007_reads_the_saved_totals() {
        assert_eq!(parse_totals(&example_json().to_string()), Some(example()));
    }

    #[test]
    fn fr_usage_008_file_holds_only_numbers_and_the_day() {
        let written: Value = serde_json::from_str(&totals_json(&example())).expect("json");
        assert_eq!(written, example_json());
    }

    #[test]
    fn fr_usage_007_broken_text_is_none() {
        for text in ["", "{", "not json", "null", "[]", "{}"] {
            assert_eq!(parse_totals(text), None, "{text}");
        }
    }

    #[test]
    fn fr_usage_007_other_version_is_none() {
        let mut file = example_json();
        file["version"] = json!(2);
        assert_eq!(parse_totals(&file.to_string()), None);
    }

    #[test]
    fn fr_usage_007_missing_number_or_day_is_none() {
        for (pointer, key) in [
            ("", "version"),
            ("", "day"),
            ("", "agents"),
            ("/agents", "claude"),
            ("/agents", "codex"),
            ("/agents/claude", "today"),
            ("/agents/claude", "total"),
            ("/agents/codex", "today"),
            ("/agents/codex", "total"),
        ] {
            let mut file = example_json();
            file.pointer_mut(pointer)
                .and_then(Value::as_object_mut)
                .and_then(|o| o.remove(key))
                .expect("key to remove");
            assert_eq!(parse_totals(&file.to_string()), None, "{pointer}/{key}");
        }
    }

    proptest! {
        #[test]
        fn fr_usage_007_totals_round_trip(
            day in "20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|1[0-9]|2[0-8])",
            n in any::<[u64; 4]>(),
        ) {
            let totals = Totals {
                day,
                claude: AgentTotals { today: n[0], total: n[1] },
                codex: AgentTotals { today: n[2], total: n[3] },
            };
            prop_assert_eq!(parse_totals(&totals_json(&totals)), Some(totals));
        }
    }
}
