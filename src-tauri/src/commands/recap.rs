use crate::agent::domain::assemble::installed_path;
use crate::commands::onboarding::load_selection;
use crate::error::RecapWindowError;
use crate::events::RECAP_VIDEO;
use crate::platform::{self, AgentCli};
use crate::recap::domain::model::{RecapError, RecapRequest, RecapSummary, RecapVideo};
use crate::recap::summarize::{summarize, RECAP_LIMIT};
use crate::state::{AgentDetection, RecapVideoState, SelectionState, ShellEnvState};
use crate::window;
use tauri::Emitter;

/// 고른 세션의 대화 기록을 읽어 시작 설정에서 고른 에이전트와 모델에 세션별로 요약시킨다. 사용자 구독 사용량을 쓴다(D-06).
/// 대화 내용은 CLI에 넘기기만 하고 디스크에 남기지 않는다(FR-RECAP-017).
#[tauri::command]
pub async fn create_recap(
    request: RecapRequest,
    app: tauri::AppHandle,
    selection: tauri::State<'_, SelectionState>,
    detection: tauri::State<'_, AgentDetection>,
    shell_env: tauri::State<'_, ShellEnvState>,
) -> Result<RecapSummary, RecapError> {
    let selection = load_selection(&app, &selection)
        .await
        .ok_or(RecapError::NoSelection)?;
    let path = detection
        .latest()
        .await
        .and_then(|detection| installed_path(&detection, selection.agent, &selection.environment))
        .ok_or(RecapError::NotInstalled)?;
    // 감지 때 읽은 환경을 쓴다. 셸을 다시 띄우지 않는다(FR-AGENT-015)
    let host = AgentCli::new(shell_env.env_or(platform::app_env));
    summarize(
        &host,
        selection.agent,
        &selection.environment,
        &path,
        &selection.model,
        &request,
        RECAP_LIMIT,
    )
    .await
}

/// 영상을 보관하고 영상 창을 작은 창 옆에 연다. 영상 창이 이미 열려 있으면 새 영상을 이벤트로 넘긴다.
#[tauri::command]
pub fn open_recap_video(
    video: RecapVideo,
    app: tauri::AppHandle,
    state: tauri::State<'_, RecapVideoState>,
) -> Result<(), RecapWindowError> {
    state.set(video.clone());
    let _ = app.emit_to(window::recap::LABEL, RECAP_VIDEO, video);
    window::recap::open(&app).map_err(|e| RecapWindowError::WindowFailed {
        message: e.to_string(),
    })
}

/// 마지막으로 넘긴 영상. 영상 창이 처음 열릴 때 읽는다. 없으면 None이다.
#[tauri::command]
pub fn recap_video(state: tauri::State<'_, RecapVideoState>) -> Option<RecapVideo> {
    state.get()
}
