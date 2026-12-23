//! 앱을 켤 때 열 창을 정한다. 저장한 에이전트가 설치되어 있고 로그인되어 있으면 작은 창을, 그 밖에는 시작 설정 창을 연다.

use super::agent_detection;
use crate::agent::domain::model::{Detection, Trigger};
use crate::commands::{onboarding::load_selection, shell::saved_shell};
use crate::login::check::{installed_login, LOGIN_CHECK_LIMIT};
use crate::login::domain::model::LoginStatus;
use crate::model::domain::model::Selection;
use crate::placement::startup_window;
use crate::platform::{self, AgentCli};
use crate::shell::choice::startup_shell;
use crate::shell::model::ShellKind;
use crate::state::{OnboardingShown, SelectionState, ShellEnvState, WindowSwitch};
use crate::window;
use tauri::Manager;

/// 앱 시작 감지와 첫 창 열기를 띄운다. 훅 설치는 `hook_install`이 감지 결과를 기다렸다가 따로 한다.
pub fn spawn(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(run(app));
}

async fn run(app: tauri::AppHandle) {
    let saved = load_selection(&app, &app.state::<SelectionState>()).await;
    let shell = startup_shell(
        platform::DETECT_AT_STARTUP,
        saved.is_some(),
        saved_shell(&app).await,
        platform::git_bash_available(),
    );
    let Some(saved) = saved else {
        // 확인할 에이전트가 없으므로 감지를 기다리지 않고 창부터 보인다
        tokio::join!(
            window::onboarding::show_at_startup(app.clone()),
            detect(&app, shell)
        );
        return;
    };
    let login = match detect(&app, shell).await {
        Some(detection) => Some(saved_login(&app, &detection, &saved).await),
        None => None,
    };
    if startup_window(login.as_ref()) == window::main::LABEL {
        match open_main(&app, saved).await {
            Ok(()) => return,
            Err(error) => eprintln!("작은 창을 열지 못해 시작 설정 창을 엽니다: {error}"),
        }
    }
    window::onboarding::show_at_startup(app).await;
}

/// `shell`이 있으면 그 셸로 앱 시작 감지를 한다. 멈춘 WSL 배포판은 켜지 않는다.
async fn detect(app: &tauri::AppHandle, shell: Option<ShellKind>) -> Option<Detection> {
    let shell = shell?;
    Some(
        agent_detection::run_if_shell_changed(app, Trigger::Startup, shell)
            .await
            .detection,
    )
}

/// 저장한 에이전트의 로그인 상태. 감지 때 읽은 셸 환경을 다시 쓴다(FR-AGENT-015).
async fn saved_login(
    app: &tauri::AppHandle,
    detection: &Detection,
    saved: &Selection,
) -> LoginStatus {
    let host = AgentCli::new(app.state::<ShellEnvState>().env_or(platform::app_env));
    installed_login(
        &host,
        detection,
        saved.agent,
        &saved.environment,
        LOGIN_CHECK_LIMIT,
    )
    .await
}

/// 시작 설정 없이 작은 창을 열고 저장한 값을 이번 실행의 값으로 보관한다.
/// 확인하는 동안 사용자가 시작 설정을 마쳤으면 새로 고른 값을 덮지 않도록 아무것도 하지 않는다.
async fn open_main(app: &tauri::AppHandle, saved: Selection) -> tauri::Result<()> {
    let switch = app.state::<WindowSwitch>();
    let _guard = switch.0.lock().await;
    let state = app.state::<SelectionState>();
    if state.get().is_some() {
        return Ok(());
    }
    window::main::open(app, None)?;
    state.set(saved);
    // 숨긴 채 만들어 둔 시작 설정 창을 없앤다. 확인하는 동안 사용자가 열었던 창은 숨겼더라도 진행하던 단계가 있으므로 그대로 둔다
    if !app.state::<OnboardingShown>().get() {
        if let Some(onboarding) = app.get_webview_window(window::onboarding::LABEL) {
            let _ = onboarding.destroy();
        }
    }
    Ok(())
}
