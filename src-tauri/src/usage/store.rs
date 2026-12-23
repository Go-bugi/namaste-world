use super::domain::file::{parse_totals, totals_json};
use super::domain::ledger::Totals;
use std::future::Future;
use std::io;
use std::path::{Path, PathBuf};

/// 사용량 파일과 대화 기록 접근. `platform/`의 `NativeFs`가 구현하고 테스트는 메모리 구현을 쓴다.
pub trait UsageFs: Sync {
    /// 파일 전체. 없으면 `Ok(None)`이다.
    fn read(&self, path: &Path) -> impl Future<Output = io::Result<Option<String>>> + Send;

    /// 부모 폴더를 만들고, 임시 파일에 쓴 뒤 바꿔치기한다.
    fn write(&self, path: &Path, contents: &str) -> impl Future<Output = io::Result<()>> + Send;

    /// 파일 이름을 바꾼다. `to`가 있으면 덮어쓴다.
    fn rename(&self, from: &Path, to: &Path) -> impl Future<Output = io::Result<()>> + Send;

    /// `offset`부터 줄바꿈으로 끝난 줄 가운데 `keep`이 true인 줄과 다음에 읽을 위치.
    /// 줄바꿈이 아직 없는 마지막 줄은 읽지 않은 것으로 둔다. 파일이 `offset`보다 짧으면 처음부터 읽는다.
    /// 파일이 없으면 `NotFound` 에러다.
    fn read_lines(
        &self,
        path: &Path,
        offset: u64,
        keep: fn(&str) -> bool,
    ) -> impl Future<Output = io::Result<(Vec<String>, u64)>> + Send;
}

/// 불러온 사용량.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Loaded {
    pub totals: Totals,
    /// 파일이 있는데 읽기 자체가 실패했으면 false. 이때는 이번 실행에서 저장하지 않는다.
    pub writable: bool,
}

/// 사용량을 불러온다. `today`는 지금 현지 날짜이고, 저장한 날짜와 다르면 오늘 사용량은 0이다.
///
/// - 파일이 없으면 0이다.
/// - 내용이 깨졌으면 `<파일 이름>.bak`으로 옮기고(이미 있으면 덮어씀) 0이다.
/// - 읽기 자체가 실패하면 파일을 건드리지 않고 0이며 `writable`이 false다.
pub async fn load(fs: &impl UsageFs, path: &Path, today: &str) -> Loaded {
    let empty = |writable| Loaded {
        totals: Totals::empty(today),
        writable,
    };
    let text = match fs.read(path).await {
        Ok(Some(text)) => text,
        Ok(None) => return empty(true),
        // 내용이 글자로 읽히지 않는 파일도 깨진 파일이다
        Err(error) if error.kind() == io::ErrorKind::InvalidData => String::new(),
        Err(_) => return empty(false),
    };
    if let Some(totals) = parse_totals(&text) {
        return Loaded {
            totals: totals.rolled_to(today),
            writable: true,
        };
    }
    // 백업에 실패해도 0부터 시작한다. 다음 저장이 깨진 파일을 덮어쓴다
    let _ = fs.rename(path, &backup_path(path)).await;
    empty(true)
}

/// 깨진 사용량 파일을 옮길 경로. 같은 폴더의 `<파일 이름>.bak`이다.
fn backup_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".bak");
    path.with_file_name(name)
}

/// 사용량을 쓴다. 실패는 그대로 돌려준다.
pub async fn save(fs: &impl UsageFs, path: &Path, totals: &Totals) -> io::Result<()> {
    fs.write(path, &totals_json(totals)).await
}

#[cfg(test)]
mod tests {
    use super::super::domain::file::totals_json;
    use super::super::domain::ledger::AgentTotals;
    use super::*;
    use std::collections::BTreeMap;
    use std::path::PathBuf;
    use std::sync::Mutex;

    const FILE: &str = "/data/usage.json";
    const BACKUP: &str = "/data/usage.json.bak";
    const YESTERDAY: &str = "2026-12-22";
    const TODAY: &str = "2026-12-23";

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

    fn totals(day: &str, claude: (u64, u64), codex: (u64, u64)) -> Totals {
        let sums = |(today, total)| AgentTotals { today, total };
        Totals {
            day: day.into(),
            claude: sums(claude),
            codex: sums(codex),
        }
    }

    fn loaded(totals: Totals, writable: bool) -> Loaded {
        Loaded { totals, writable }
    }

    #[tokio::test]
    async fn fr_usage_007_missing_file_starts_from_zero() {
        let fs = MemFs::default();
        assert_eq!(
            load(&fs, Path::new(FILE), TODAY).await,
            loaded(totals(TODAY, (0, 0), (0, 0)), true)
        );
        assert_eq!(fs.all(), BTreeMap::new());
    }

    #[tokio::test]
    async fn fr_usage_007_saved_totals_are_loaded_again() {
        let fs = MemFs::default();
        let saved = totals(TODAY, (5_000, 8_000), (20, 300));
        save(&fs, Path::new(FILE), &saved).await.expect("saved");
        assert_eq!(load(&fs, Path::new(FILE), TODAY).await, loaded(saved, true));
        // 파일은 하나만 쓴다
        assert_eq!(fs.all().into_keys().collect::<Vec<_>>(), [Path::new(FILE)]);
    }

    #[tokio::test]
    async fn fr_usage_004_file_from_yesterday_keeps_only_totals() {
        let saved = totals_json(&totals(YESTERDAY, (5_000, 9_000), (20, 300)));
        let fs = MemFs::with(&[(FILE, &saved)]);
        assert_eq!(
            load(&fs, Path::new(FILE), TODAY).await,
            loaded(totals(TODAY, (0, 9_000), (0, 300)), true)
        );
    }

    #[tokio::test]
    async fn fr_usage_007_broken_file_moves_to_backup_and_starts_from_zero() {
        let fs = MemFs::with(&[(FILE, "{ broken"), (BACKUP, "older backup")]);
        assert_eq!(
            load(&fs, Path::new(FILE), TODAY).await,
            loaded(totals(TODAY, (0, 0), (0, 0)), true)
        );
        assert_eq!(fs.all(), MemFs::with(&[(BACKUP, "{ broken")]).all());
    }

    #[tokio::test]
    async fn fr_usage_007_unreadable_file_is_left_alone_and_not_writable() {
        let fs = MemFs {
            denied: vec![FILE.into()],
            ..MemFs::with(&[(FILE, "secret")])
        };
        assert_eq!(
            load(&fs, Path::new(FILE), TODAY).await,
            loaded(totals(TODAY, (0, 0), (0, 0)), false)
        );
        assert_eq!(fs.all(), MemFs::with(&[(FILE, "secret")]).all());
    }

    #[tokio::test]
    async fn fr_usage_007_save_returns_the_write_error() {
        let fs = MemFs {
            denied: vec![FILE.into()],
            ..MemFs::default()
        };
        let result = save(&fs, Path::new(FILE), &totals(TODAY, (1, 1), (0, 0))).await;
        assert_eq!(
            result.map_err(|e| e.kind()),
            Err(io::ErrorKind::PermissionDenied)
        );
    }
}
