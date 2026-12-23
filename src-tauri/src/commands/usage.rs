use crate::state::UsageState;
use crate::usage::domain::model::UsageStatus;

/// 에이전트별 토큰 사용량. 저장한 사용량을 불러오기 전이면 끝날 때까지 기다린다.
#[tauri::command]
pub async fn usage_status(state: tauri::State<'_, UsageState>) -> Result<UsageStatus, ()> {
    state.latest().await.ok_or(())
}
