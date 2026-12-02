/// 진행 상황 파일 형식의 버전.
const VERSION: u64 = 1;

/// 저장하는 진행 상황. 레벨은 경험치에서 계산하므로 담지 않는다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Progress {
    /// 누적 경험치(단위, 1단위 = 0.05점).
    pub xp_units: u64,
}

/// 진행 상황 파일 내용을 해석한다. JSON 객체가 아니거나 `version`이 1이 아니거나
/// `xpUnits`가 0 이상의 정수가 아니면 `None`이다.
pub fn parse_progress(text: &str) -> Option<Progress> {
    let value: serde_json::Value = serde_json::from_str(text).ok()?;
    let object = value.as_object()?;
    object
        .get("version")
        .and_then(serde_json::Value::as_u64)
        .filter(|version| *version == VERSION)?;
    let xp_units = object.get("xpUnits")?.as_u64()?;
    Some(Progress { xp_units })
}

/// 파일에 쓸 내용(`{"version":1,"xpUnits":N}`). `parse_progress(&progress_json(p)) == Some(p)`다.
pub fn progress_json(progress: &Progress) -> String {
    serde_json::json!({ "version": VERSION, "xpUnits": progress.xp_units }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    use serde_json::{json, Value};

    #[test]
    fn fr_level_004_parses_saved_progress() {
        assert_eq!(
            parse_progress(r#"{"version":1,"xpUnits":12400}"#),
            Some(Progress { xp_units: 12_400 })
        );
        assert_eq!(
            parse_progress(r#"{"version":1,"xpUnits":0}"#),
            Some(Progress { xp_units: 0 })
        );
    }

    #[test]
    fn fr_level_004_unreadable_contents_are_none() {
        for text in [
            "",
            "not json",
            "{\"version\":1,",
            "[]",
            "42",
            "null",
            r#"{"xpUnits":10}"#,
            r#"{"version":1}"#,
            r#"{"version":2,"xpUnits":10}"#,
            r#"{"version":"1","xpUnits":10}"#,
            r#"{"version":1,"xpUnits":-1}"#,
            r#"{"version":1,"xpUnits":1.5}"#,
            r#"{"version":1,"xpUnits":"10"}"#,
            r#"{"version":1,"xpUnits":null}"#,
        ] {
            assert_eq!(parse_progress(text), None, "{text}");
        }
    }

    #[test]
    fn fr_level_004_file_holds_only_version_and_xp() {
        let text = progress_json(&Progress { xp_units: 12_410 });
        let value: Value = serde_json::from_str(&text).expect("JSON이어야 한다");
        assert_eq!(value, json!({ "version": 1, "xpUnits": 12_410 }));
    }

    proptest! {
        #[test]
        fn fr_level_004_round_trip(xp in any::<u64>()) {
            let p = Progress { xp_units: xp };
            prop_assert_eq!(parse_progress(&progress_json(&p)), Some(p));
        }

        #[test]
        fn fr_level_004_any_text_never_panics(text in ".{0,64}") {
            let _ = parse_progress(&text);
        }
    }
}
