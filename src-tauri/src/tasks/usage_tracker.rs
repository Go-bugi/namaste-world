use crate::agent::domain::model::AgentKind;
use crate::events::USAGE_CHANGED;
use crate::hook::domain::model::HookEvent;
use crate::platform::NativeFs;
use crate::state::UsageState;
use crate::usage::collect::{collect, Offsets};
use crate::usage::domain::ledger::{Ledger, Totals};
use crate::usage::domain::source::{source_of, transcript_path, Source};
use crate::usage::store::{self, Loaded};
use chrono::{DateTime, Local, Utc};
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{Emitter, Manager};
use tokio::sync::mpsc;
use tokio::time::Instant;

/// 사용량 파일 이름. 진행 상황 파일과 같은 앱 데이터 폴더에 둔다.
const USAGE_FILE: &str = "usage.json";
/// 이벤트를 받고 다시 읽을 때까지의 시간. 이벤트가 온 순간에는 마지막 응답이 기록에 없을 수 있다.
const REREAD_AFTER: [Duration; 2] = [Duration::from_millis(1000), Duration::from_millis(2500)];
/// 날짜가 바뀌었는지 확인하는 간격. 컴퓨터가 잠들었다 깨도 어긋나지 않게 자정까지 기다리지 않고 자주 본다.
const DAY_CHECK: Duration = Duration::from_secs(30);

/// 사용량을 불러온 뒤 훅 이벤트를 받아 대화 기록의 토큰을 세는 작업을 띄운다. 돌려받은 송신기로 이벤트를 넘긴다.
pub fn spawn(app: tauri::AppHandle) -> mpsc::UnboundedSender<HookEvent> {
    let (sender, receiver) = mpsc::unbounded_channel();
    // 불러오는 동안 끝난 응답도 세도록 시작 시각을 먼저 잡는다
    let since_ms = Utc::now().timestamp_millis();
    tauri::async_runtime::spawn(run(app, receiver, since_ms));
    sender
}

/// 나중에 다시 읽을 기록.
struct Reread {
    at: Instant,
    agent: AgentKind,
    source: Source,
}

struct Tracker {
    app: tauri::AppHandle,
    /// 저장할 파일. 앱 데이터 폴더를 모르거나 파일을 읽지 못했으면 None이고 메모리로만 센다.
    path: Option<PathBuf>,
    ledger: Ledger,
    saved: Totals,
    offsets: Offsets,
}

async fn run(app: tauri::AppHandle, mut events: mpsc::UnboundedReceiver<HookEvent>, since_ms: i64) {
    let path = app
        .path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(USAGE_FILE));
    let Loaded { totals, writable } = match &path {
        Some(path) => store::load(&NativeFs, path, &today()).await,
        None => Loaded {
            totals: Totals::empty(&today()),
            writable: false,
        },
    };
    let mut tracker = Tracker {
        app,
        path: path.filter(|_| writable),
        ledger: Ledger::new(totals.clone(), since_ms),
        saved: totals,
        offsets: Offsets::new(),
    };
    tracker.publish().await;

    // 세션마다 앞서 받은 기록 경로. 큰 이벤트는 경로 없이 온다
    let mut known: HashMap<(&'static str, String), String> = HashMap::new();
    let mut rereads: Vec<Reread> = Vec::new();
    let mut day_check = tokio::time::interval(DAY_CHECK);
    loop {
        let next_reread = rereads.iter().map(|reread| reread.at).min();
        tokio::select! {
            event = events.recv() => {
                let Some(event) = event else { return };
                let agent = event.agent;
                let session = event.session_id.clone().unwrap_or_default();
                let key = (agent.command(), session);
                if let Some(path) = transcript_path(&event) {
                    known.insert(key.clone(), path.to_owned());
                }
                let Some(source) = source_of(&event, known.get(&key).map(String::as_str)) else {
                    continue;
                };
                if matches!(source, Source::Files(_)) {
                    // 경로를 모를 때 세션 ID로 남긴 표시를 지운다. 이제부터는 경로로 표시한다
                    tracker.ledger.mark_read(agent, &key.1);
                }
                tracker.read(agent, &source).await;
                if matches!(source, Source::Files(_)) {
                    // 같은 기록의 예약은 새 예약으로 바꾼다
                    rereads.retain(|reread| reread.agent != agent || reread.source != source);
                    let now = Instant::now();
                    rereads.extend(REREAD_AFTER.map(|after| Reread {
                        at: now + after,
                        agent,
                        source: source.clone(),
                    }));
                }
            }
            () = wait_until(next_reread) => {
                let now = Instant::now();
                let (due, later): (Vec<_>, Vec<_>) =
                    rereads.into_iter().partition(|reread| reread.at <= now);
                rereads = later;
                for Reread { agent, source, .. } in due {
                    tracker.read(agent, &source).await;
                }
            }
            _ = day_check.tick() => {
                tracker.ledger.roll_to(&today());
                tracker.publish().await;
            }
        }
    }
}

impl Tracker {
    async fn read(&mut self, agent: AgentKind, source: &Source) {
        collect(
            &NativeFs,
            &mut self.ledger,
            &mut self.offsets,
            agent,
            source,
            &today(),
            local_day,
        )
        .await;
        self.publish().await;
    }

    /// 화면에 보일 값이 바뀌었으면 알리고, 합계가 바뀌었으면 저장한다.
    async fn publish(&mut self) {
        let status = self.ledger.status();
        if self.app.state::<UsageState>().publish(status.clone()) {
            let _ = self.app.emit(USAGE_CHANGED, status);
        }
        let Some(path) = &self.path else {
            return;
        };
        if self.ledger.totals() == &self.saved {
            return;
        }
        // 저장이 실패하면 saved를 그대로 두어 다음에 다시 쓴다
        match store::save(&NativeFs, path, self.ledger.totals()).await {
            Ok(()) => self.saved = self.ledger.totals().clone(),
            Err(error) => eprintln!("토큰 사용량을 저장하지 못했습니다: {error}"),
        }
    }
}

/// `at`까지 기다린다. None이면 끝나지 않는다.
async fn wait_until(at: Option<Instant>) {
    match at {
        Some(at) => tokio::time::sleep_until(at).await,
        None => std::future::pending().await,
    }
}

/// 지금 현지 날짜(`YYYY-MM-DD`).
fn today() -> String {
    day_text(Local::now())
}

/// Unix ms의 현지 날짜(`YYYY-MM-DD`). 나타낼 수 없는 시각이면 빈 문자열이라 오늘로 세지 않는다.
fn local_day(at_ms: i64) -> String {
    DateTime::from_timestamp_millis(at_ms)
        .map(|at| day_text(at.with_timezone(&Local)))
        .unwrap_or_default()
}

fn day_text(at: DateTime<Local>) -> String {
    at.format("%Y-%m-%d").to_string()
}
