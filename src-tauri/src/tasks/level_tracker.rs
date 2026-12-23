use crate::events::{LEVEL_CHANGED, LEVEL_PROGRESS};
use crate::hook::domain::model::HookEvent;
use crate::level::domain::level::{apply_unless_onboarding, progress_of};
use crate::level::domain::progress::Progress;
use crate::level::store;
use crate::platform::NativeFs;
use crate::state::{LevelState, SelectionState};
use std::path::PathBuf;
use tauri::{Emitter, Manager};
use tokio::sync::mpsc;

/// 진행 상황 파일 이름. 시작 설정 선택 파일과 같은 앱 데이터 폴더에 둔다.
const LEVEL_FILE: &str = "level.json";

/// 진행 상황을 불러온 뒤 훅 이벤트를 받아 경험치를 쌓는 작업을 띄운다. 돌려받은 송신기로 이벤트를 넘긴다.
/// 불러오기 전에 온 이벤트는 채널에 쌓였다가 불러온 뒤 반영한다.
pub fn spawn(app: tauri::AppHandle) -> mpsc::UnboundedSender<HookEvent> {
    let (sender, receiver) = mpsc::unbounded_channel();
    tauri::async_runtime::spawn(run(app, receiver));
    sender
}

async fn run(app: tauri::AppHandle, mut events: mpsc::UnboundedReceiver<HookEvent>) {
    let path = app
        .path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(LEVEL_FILE));
    let mut progress = match &path {
        Some(path) => store::load(&NativeFs, path).await,
        None => Progress::default(),
    };
    app.state::<LevelState>()
        .publish(progress_of(progress.xp_units));

    while let Some(first) = events.recv().await {
        // 몰려온 이벤트는 모두 반영한 뒤 한 번만 저장한다
        let mut changed = None;
        let mut next = Some(first);
        let before = progress.xp_units;
        // 이번 실행에서 시작 설정을 처음 마치기 전에 받은 이벤트는 세지 않는다. 작은 창으로 넘어갈 때 고른 값이 보관된다.
        // 마친 뒤 메뉴 막대 아이콘으로 시작 설정을 다시 열어도 그동안의 이벤트는 센다
        let setup_pending = app.state::<SelectionState>().get().is_none();
        while let Some(event) = next {
            let (xp_units, status) =
                apply_unless_onboarding(setup_pending, progress.xp_units, &event);
            progress.xp_units = xp_units;
            changed = status.or(changed);
            next = events.try_recv().ok();
        }
        if progress.xp_units != before {
            // 파일 쓰기를 기다리지 않고 화면부터 바꾼다
            let shown = progress_of(progress.xp_units);
            app.state::<LevelState>().publish(shown);
            let _ = app.emit(LEVEL_PROGRESS, shown);
            save(path.as_ref(), &progress).await;
        }
        if let Some(status) = changed {
            let _ = app.emit(LEVEL_CHANGED, status);
        }
    }
}

/// 저장이 실패해도 메모리의 값으로 계속 세고 다음 이벤트 때 다시 쓴다.
async fn save(path: Option<&PathBuf>, progress: &Progress) {
    let Some(path) = path else {
        return;
    };
    if let Err(error) = store::save(&NativeFs, path, progress).await {
        eprintln!("레벨 진행 상황을 저장하지 못했습니다: {error}");
    }
}
