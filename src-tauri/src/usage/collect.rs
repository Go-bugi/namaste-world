use super::domain::ledger::Ledger;
use super::domain::source::Source;
use super::domain::transcript::{may_hold_usage, parse_line};
use super::store::UsageFs;
use crate::agent::domain::model::AgentKind;
use std::collections::HashMap;
use std::path::Path;

/// 파일마다 다음에 읽을 위치. 이번 실행 동안만 메모리에 둔다.
pub type Offsets = HashMap<String, u64>;

/// `source`의 새 줄을 읽어 ledger에 더하고, 읽기 성공과 실패를 표시한다. 한 파일이 실패해도 나머지는 읽는다.
pub async fn collect(
    fs: &impl UsageFs,
    ledger: &mut Ledger,
    offsets: &mut Offsets,
    agent: AgentKind,
    source: &Source,
    today: &str,
    day_of: impl Fn(i64) -> String,
) {
    let paths = match source {
        Source::Files(paths) => paths,
        Source::Unknown(session) => {
            ledger.mark_unread(agent, session);
            return;
        }
    };
    let keep: fn(&str) -> bool = match agent {
        AgentKind::Claude => |line| may_hold_usage(AgentKind::Claude, line),
        AgentKind::Codex => |line| may_hold_usage(AgentKind::Codex, line),
    };
    for path in paths {
        let offset = offsets.get(path).copied().unwrap_or(0);
        let Ok((lines, next)) = fs.read_lines(Path::new(path), offset, keep).await else {
            ledger.mark_unread(agent, path);
            continue;
        };
        let responses = lines
            .iter()
            .filter_map(|line| parse_line(agent, path, line))
            .collect();
        ledger.add(agent, responses, today, &day_of);
        ledger.mark_read(agent, path);
        offsets.insert(path.clone(), next);
    }
}

#[cfg(test)]
mod tests {
    use super::super::domain::file::totals_json;
    use super::super::domain::ledger::{AgentTotals, Totals};
    use super::*;
    use serde_json::json;
    use std::collections::BTreeMap;
    use std::io;
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    const TODAY: &str = "2026-12-23";
    /// 이번 실행을 시작한 시각. 2026-12-23T00:00:00Z다.
    const SINCE: i64 = 20_810 * 86_400_000;
    const BEFORE: &str = "2026-12-22T23:00:00.000Z";
    const AFTER: &str = "2026-12-23T01:00:00.000Z";

    /// 메모리 파일 시스템. `denied`에 든 경로는 읽기와 쓰기가 모두 실패한다.
    #[derive(Default)]
    struct MemFs {
        files: Mutex<BTreeMap<PathBuf, String>>,
        denied: Vec<PathBuf>,
    }

    impl MemFs {
        fn with(files: &[(&str, &str)]) -> Self {
            let fs = Self::default();
            for (path, text) in files {
                fs.put(path, text);
            }
            fs
        }

        fn put(&self, path: &str, text: &str) {
            self.files.lock().unwrap().insert(path.into(), text.into());
        }

        fn all(&self) -> BTreeMap<PathBuf, String> {
            self.files.lock().unwrap().clone()
        }

        fn get(&self, path: &Path) -> io::Result<Option<String>> {
            if self.denied.iter().any(|d| d == path) {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            Ok(self.files.lock().unwrap().get(path).cloned())
        }
    }

    impl UsageFs for MemFs {
        async fn read(&self, path: &Path) -> io::Result<Option<String>> {
            self.get(path)
        }

        async fn write(&self, path: &Path, contents: &str) -> io::Result<()> {
            self.get(path)?;
            self.files
                .lock()
                .unwrap()
                .insert(path.into(), contents.into());
            Ok(())
        }

        async fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
            let mut files = self.files.lock().unwrap();
            let text = files.remove(from).ok_or(io::ErrorKind::NotFound)?;
            files.insert(to.into(), text);
            Ok(())
        }

        async fn read_lines(
            &self,
            path: &Path,
            offset: u64,
            keep: fn(&str) -> bool,
        ) -> io::Result<(Vec<String>, u64)> {
            let text = self.get(path)?.ok_or(io::ErrorKind::NotFound)?;
            let start = Some(offset as usize)
                .filter(|o| *o <= text.len())
                .unwrap_or(0);
            let end = text[start..].rfind('\n').map_or(start, |i| start + i + 1);
            let lines = text[start..end].lines().filter(|l| keep(l));
            Ok((lines.map(str::to_owned).collect(), end as u64))
        }
    }

    fn line(id: &str, at: &str, tokens: u64) -> String {
        let line = json!({
            "type": "assistant",
            "timestamp": at,
            "sessionId": "session-secret",
            "cwd": "/Users/me/project",
            "message": {
                "id": id,
                "content": [{ "type": "text", "text": "answer-secret" }],
                "usage": { "input_tokens": 0, "output_tokens": tokens },
            },
        });
        format!("{line}\n")
    }

    /// 한 번의 실행. 읽은 위치와 집계를 이어 간다.
    struct Run {
        ledger: Ledger,
        offsets: Offsets,
    }

    impl Run {
        fn new(total: u64) -> Self {
            let sums = |total| AgentTotals { today: 0, total };
            let totals = Totals {
                day: TODAY.into(),
                claude: sums(total),
                codex: sums(0),
            };
            Self {
                ledger: Ledger::new(totals, SINCE),
                offsets: Offsets::new(),
            }
        }

        async fn read(&mut self, fs: &MemFs, source: &Source) {
            let day_of = |at_ms| if at_ms < SINCE { "2026-12-22" } else { TODAY }.to_owned();
            collect(
                fs,
                &mut self.ledger,
                &mut self.offsets,
                AgentKind::Claude,
                source,
                TODAY,
                day_of,
            )
            .await;
        }

        async fn read_files(&mut self, fs: &MemFs, paths: &[&str]) {
            let paths = paths.iter().map(|p| (*p).to_owned()).collect();
            self.read(fs, &Source::Files(paths)).await;
        }

        /// Claude Code의 누적 토큰과 읽지 못한 기록이 있는지.
        fn claude(&self) -> (u64, bool) {
            let status = self.ledger.status();
            (status.agents[0].total, status.agents[0].has_uncounted)
        }
    }

    #[tokio::test]
    async fn fr_usage_001_restarted_app_adds_only_the_new_response() {
        let text = line("old", BEFORE, 5_000) + &line("new", AFTER, 1_000);
        let fs = MemFs::with(&[("/a", &text)]);
        let mut run = Run::new(5_000);
        run.read_files(&fs, &["/a"]).await;
        assert_eq!(run.claude(), (6_000, false));
        assert_eq!(run.ledger.totals().claude.today, 1_000);
    }

    #[tokio::test]
    async fn fr_usage_003_reading_again_adds_only_new_lines() {
        let first = line("a", AFTER, 1_502).repeat(3);
        let fs = MemFs::with(&[("/a", &first)]);
        let mut run = Run::new(0);
        for _ in 0..2 {
            run.read_files(&fs, &["/a"]).await;
            assert_eq!(run.claude(), (1_502, false));
        }
        assert_eq!(run.offsets.get("/a"), Some(&(first.len() as u64)));
        fs.put("/a", &(first + &line("b", AFTER, 8)));
        run.read_files(&fs, &["/a"]).await;
        assert_eq!(run.claude(), (1_510, false));
    }

    #[tokio::test]
    async fn fr_usage_003_response_copied_to_another_file_counts_once() {
        let copied = line("a", AFTER, 100);
        let resumed = copied.clone() + &line("b", AFTER, 7);
        let fs = MemFs::with(&[("/a", &copied), ("/b", &resumed)]);
        let mut run = Run::new(0);
        run.read_files(&fs, &["/a"]).await;
        run.read_files(&fs, &["/b"]).await;
        assert_eq!(run.claude(), (107, false));
    }

    #[tokio::test]
    async fn fr_usage_005_subagent_file_is_added_to_the_same_agent() {
        let (main, sub) = (line("m", AFTER, 2_000), line("s", AFTER, 7_000));
        let fs = MemFs::with(&[("/main", &main), ("/sub", &sub)]);
        let mut run = Run::new(0);
        run.read_files(&fs, &["/main", "/sub"]).await;
        assert_eq!(run.claude(), (9_000, false));
    }

    #[tokio::test]
    async fn fr_usage_006_unreadable_file_is_marked_and_the_rest_is_counted() {
        let ok = line("a", AFTER, 40);
        let fs = MemFs {
            denied: vec!["/wsl".into()],
            ..MemFs::with(&[("/wsl", &line("w", AFTER, 9)), ("/a", &ok)])
        };
        let mut run = Run::new(0);
        run.read_files(&fs, &["/wsl"]).await;
        assert_eq!(run.claude(), (0, true));
        run.read_files(&fs, &["/wsl", "/a"]).await;
        assert_eq!(run.claude(), (40, true));
    }

    #[tokio::test]
    async fn fr_usage_006_file_that_appears_later_is_counted_and_unmarked() {
        let fs = MemFs::default();
        let mut run = Run::new(0);
        run.read_files(&fs, &["/a"]).await;
        assert_eq!(run.claude(), (0, true));
        fs.put("/a", &line("a", AFTER, 40));
        run.read_files(&fs, &["/a"]).await;
        assert_eq!(run.claude(), (40, false));
    }

    #[tokio::test]
    async fn fr_usage_006_session_without_a_path_is_marked() {
        let mut run = Run::new(3);
        run.read(&MemFs::default(), &Source::Unknown("s1".into()))
            .await;
        assert_eq!(run.claude(), (3, true));
    }

    #[tokio::test]
    async fn fr_usage_006_unfinished_last_line_is_counted_after_it_is_complete() {
        let (done, writing) = (line("a", AFTER, 40), line("b", AFTER, 2));
        let half = done.clone() + &writing[..writing.len() / 2];
        let fs = MemFs::with(&[("/a", &half)]);
        let mut run = Run::new(0);
        run.read_files(&fs, &["/a"]).await;
        assert_eq!(run.claude(), (40, false));
        fs.put("/a", &(done + &writing));
        run.read_files(&fs, &["/a"]).await;
        assert_eq!(run.claude(), (42, false));
    }

    #[tokio::test]
    async fn fr_usage_006_lines_it_cannot_parse_are_skipped() {
        let text = format!(
            "not json\n{}{{\"type\":\"assistant\",\"usage\n{}",
            line("a", AFTER, 40),
            line("b", AFTER, 2)
        );
        let fs = MemFs::with(&[("/a", &text)]);
        let mut run = Run::new(0);
        run.read_files(&fs, &["/a"]).await;
        assert_eq!(run.claude(), (42, false));
    }

    #[tokio::test]
    async fn fr_usage_008_saved_text_has_no_content_path_or_session() {
        let fs = MemFs::with(&[("/logs/session-secret.jsonl", &line("a", AFTER, 40))]);
        let before = fs.all();
        let mut run = Run::new(0);
        run.read_files(&fs, &["/logs/session-secret.jsonl", "/logs/missing-secret"])
            .await;
        run.read(&fs, &Source::Unknown("unknown-secret".into()))
            .await;
        assert_eq!(run.claude(), (40, true));
        let saved = totals_json(run.ledger.totals());
        for private in ["secret", "/logs", "/Users/me/project"] {
            assert!(!saved.contains(private), "{saved}");
        }
        // 대화 기록은 그대로다
        assert_eq!(fs.all(), before);
    }
}
