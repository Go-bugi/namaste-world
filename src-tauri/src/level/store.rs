use crate::level::domain::progress::{parse_progress, progress_json, Progress};
use std::future::Future;
use std::io;
use std::path::{Path, PathBuf};

/// 진행 상황 파일 접근. `platform/`의 `NativeFs`가 구현하고 테스트는 메모리 구현을 쓴다.
pub trait ProgressFs: Sync {
    /// 파일 내용. 없으면 `Ok(None)`이다.
    fn read(&self, path: &Path) -> impl Future<Output = io::Result<Option<String>>> + Send;

    /// 부모 폴더를 만들고, 임시 파일에 쓴 뒤 바꿔치기한다.
    fn write(&self, path: &Path, contents: &str) -> impl Future<Output = io::Result<()>> + Send;

    /// 파일 이름을 바꾼다. `to`가 있으면 덮어쓴다.
    fn rename(&self, from: &Path, to: &Path) -> impl Future<Output = io::Result<()>> + Send;
}

/// 진행 상황을 불러온다.
///
/// - 파일이 없으면 0이다.
/// - 읽었는데 내용을 해석하지 못하면 `<파일 이름>.bak`으로 옮기고(이미 있으면 덮어씀) 0이다.
/// - 읽기 자체가 실패하면 파일을 건드리지 않고 0이다.
pub async fn load(fs: &impl ProgressFs, path: &Path) -> Progress {
    let Ok(Some(text)) = fs.read(path).await else {
        return Progress::default();
    };
    if let Some(progress) = parse_progress(&text) {
        return progress;
    }
    // 백업에 실패해도 0부터 시작한다. 다음 저장이 깨진 파일을 덮어쓴다
    let _ = fs.rename(path, &backup_path(path)).await;
    Progress::default()
}

/// 깨진 진행 상황 파일을 옮길 경로. 같은 폴더의 `<파일 이름>.bak`이다.
fn backup_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".bak");
    path.with_file_name(name)
}

/// 진행 상황을 쓴다. 실패는 그대로 돌려준다.
pub async fn save(fs: &impl ProgressFs, path: &Path, progress: &Progress) -> io::Result<()> {
    fs.write(path, &progress_json(progress)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::domain::model::AgentKind;
    use crate::hook::domain::model::HookEvent;
    use crate::level::domain::level::{apply, level_of};
    use crate::level::domain::progress::{parse_progress, progress_json};
    use serde_json::json;
    use std::collections::BTreeMap;
    use std::path::PathBuf;
    use std::sync::Mutex;

    const FILE: &str = "/data/com.namasteworld.app/level.json";
    const BACKUP: &str = "/data/com.namasteworld.app/level.json.bak";

    #[derive(Default)]
    struct MemFs {
        files: Mutex<BTreeMap<PathBuf, String>>,
        fail_read: bool,
        fail_write: bool,
    }

    impl MemFs {
        fn with(files: &[(&str, &str)]) -> MemFs {
            MemFs {
                files: Mutex::new(
                    files
                        .iter()
                        .map(|(p, c)| (PathBuf::from(p), c.to_string()))
                        .collect(),
                ),
                ..MemFs::default()
            }
        }

        fn snapshot(&self) -> BTreeMap<PathBuf, String> {
            self.files.lock().unwrap().clone()
        }
    }

    impl ProgressFs for MemFs {
        fn read(&self, path: &Path) -> impl Future<Output = io::Result<Option<String>>> + Send {
            let result = if self.fail_read {
                Err(io::Error::new(io::ErrorKind::PermissionDenied, "denied"))
            } else {
                Ok(self.files.lock().unwrap().get(path).cloned())
            };
            async move { result }
        }

        fn write(
            &self,
            path: &Path,
            contents: &str,
        ) -> impl Future<Output = io::Result<()>> + Send {
            let result = if self.fail_write {
                Err(io::Error::new(io::ErrorKind::PermissionDenied, "denied"))
            } else {
                self.files
                    .lock()
                    .unwrap()
                    .insert(path.to_path_buf(), contents.to_owned());
                Ok(())
            };
            async move { result }
        }

        fn rename(&self, from: &Path, to: &Path) -> impl Future<Output = io::Result<()>> + Send {
            let mut files = self.files.lock().unwrap();
            let result = match files.remove(from) {
                Some(contents) => {
                    files.insert(to.to_path_buf(), contents);
                    Ok(())
                }
                None => Err(io::Error::new(io::ErrorKind::NotFound, "missing")),
            };
            drop(files);
            async move { result }
        }
    }

    fn files(entries: &[(&str, &str)]) -> BTreeMap<PathBuf, String> {
        entries
            .iter()
            .map(|(p, c)| (PathBuf::from(p), c.to_string()))
            .collect()
    }

    #[tokio::test]
    async fn fr_level_004_missing_file_starts_at_zero() {
        let fs = MemFs::default();
        assert_eq!(load(&fs, Path::new(FILE)).await, Progress { xp_units: 0 });
        assert!(fs.snapshot().is_empty());
    }

    #[tokio::test]
    async fn fr_level_004_restart_continues_from_saved_xp() {
        // 620점 = 12,400단위
        let fs = MemFs::with(&[(FILE, r#"{"version":1,"xpUnits":12400}"#)]);
        let progress = load(&fs, Path::new(FILE)).await;
        assert_eq!(progress, Progress { xp_units: 12_400 });
        assert_eq!(level_of(progress.xp_units), 3);
        let question = HookEvent {
            agent: AgentKind::Claude,
            event: "UserPromptSubmit".into(),
            received_at: 0,
            session_id: None,
            tool_name: None,
            tool_use_id: None,
            is_error: None,
            cwd: None,
            agent_id: None,
            payload: None,
            truncated: false,
        };
        assert_eq!(apply(progress.xp_units, &question).0, 12_410);
    }

    #[tokio::test]
    async fn fr_level_004_corrupt_file_is_backed_up_and_starts_at_zero() {
        let fs = MemFs::with(&[(FILE, "{ not json")]);
        let progress = load(&fs, Path::new(FILE)).await;
        assert_eq!(progress, Progress { xp_units: 0 });
        assert_eq!(level_of(progress.xp_units), 1);
        assert_eq!(fs.snapshot(), files(&[(BACKUP, "{ not json")]));
    }

    #[tokio::test]
    async fn fr_level_004_corrupt_file_overwrites_old_backup() {
        let fs = MemFs::with(&[(FILE, "garbage"), (BACKUP, "older garbage")]);
        assert_eq!(load(&fs, Path::new(FILE)).await, Progress { xp_units: 0 });
        assert_eq!(fs.snapshot(), files(&[(BACKUP, "garbage")]));
    }

    #[tokio::test]
    async fn fr_level_004_read_failure_leaves_file_untouched() {
        let original = r#"{"version":1,"xpUnits":12400}"#;
        let fs = MemFs {
            fail_read: true,
            ..MemFs::with(&[(FILE, original)])
        };
        assert_eq!(load(&fs, Path::new(FILE)).await, Progress { xp_units: 0 });
        assert_eq!(fs.snapshot(), files(&[(FILE, original)]));
    }

    #[tokio::test]
    async fn fr_level_004_save_then_load_round_trips() {
        let fs = MemFs::default();
        let progress = Progress { xp_units: 12_410 };
        save(&fs, Path::new(FILE), &progress).await.unwrap();
        let written = fs.snapshot();
        assert_eq!(written.len(), 1);
        assert_eq!(
            parse_progress(&written[&PathBuf::from(FILE)]),
            Some(progress)
        );
        assert_eq!(load(&fs, Path::new(FILE)).await, progress);
    }

    #[tokio::test]
    async fn fr_level_004_save_overwrites_previous_progress() {
        let fs = MemFs::with(&[(FILE, r#"{"version":1,"xpUnits":10}"#)]);
        save(&fs, Path::new(FILE), &Progress { xp_units: 20 })
            .await
            .unwrap();
        assert_eq!(load(&fs, Path::new(FILE)).await, Progress { xp_units: 20 });
    }

    #[tokio::test]
    async fn fr_level_004_save_failure_is_returned() {
        let fs = MemFs {
            fail_write: true,
            ..MemFs::default()
        };
        assert!(save(&fs, Path::new(FILE), &Progress { xp_units: 10 })
            .await
            .is_err());
    }

    #[tokio::test]
    async fn fr_level_004_event_contents_are_not_saved() {
        let secret_prompt = "비밀 프롬프트 내용";
        let event = HookEvent {
            agent: AgentKind::Claude,
            event: "UserPromptSubmit".into(),
            received_at: 0,
            session_id: Some("sess-secret".into()),
            tool_name: None,
            tool_use_id: None,
            is_error: None,
            cwd: Some("/Users/someone/secret-project".into()),
            agent_id: None,
            payload: Some(json!({
                "prompt": secret_prompt,
                "tool_input": { "file_path": "/Users/someone/secret-project/a.rs" },
                "tool_response": { "stdout": "secret output" }
            })),
            truncated: false,
        };
        let (xp, _) = apply(0, &event);
        let fs = MemFs::default();
        save(&fs, Path::new(FILE), &Progress { xp_units: xp })
            .await
            .unwrap();
        let written = &fs.snapshot()[&PathBuf::from(FILE)];
        assert_eq!(written, &progress_json(&Progress { xp_units: 10 }));
        for needle in [
            secret_prompt,
            "secret-project",
            "a.rs",
            "secret output",
            "sess-secret",
        ] {
            assert!(!written.contains(needle), "{needle}");
        }
    }
}
