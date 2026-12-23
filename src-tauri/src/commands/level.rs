use crate::level::domain::level::{LevelProgress, LevelStatus};
use crate::state::LevelState;

/// 지금 레벨. 앱 시작 때 진행 상황을 불러오기 전이면 끝날 때까지 기다린다.
#[tauri::command]
pub async fn level_status(state: tauri::State<'_, LevelState>) -> Result<LevelStatus, ()> {
    let LevelProgress { level, .. } = state.latest().await.ok_or(())?;
    Ok(LevelStatus { level })
}

/// 지금 레벨과 경험치. 진행 상황을 불러오기 전이면 끝날 때까지 기다린다.
#[tauri::command]
pub async fn level_progress(state: tauri::State<'_, LevelState>) -> Result<LevelProgress, ()> {
    state.latest().await.ok_or(())
}
