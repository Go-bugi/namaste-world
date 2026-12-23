// 감지 로직은 OS마다 쓰는 부분이 달라(예: WSL 해석은 Windows만) 공개 모듈로 두어 다른 OS 빌드에서 미사용 경고가 나지 않게 한다
pub mod agent;
mod commands;
mod error;
mod events;
pub mod hook;
pub mod level;
pub mod login;
pub mod model;
pub mod placement;
mod platform;
pub mod recap;
pub mod shell;
mod state;
mod tasks;
mod tray;
pub mod usage;
mod window;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        // 앱을 하나만 실행한다. 다시 실행하면 새 앱을 띄우지 않고 켜져 있는 앱에서 지금 쓰는 창을 앞으로 가져온다.
        // 다른 플러그인보다 먼저 등록해야 두 번째 프로세스가 다른 초기화를 하기 전에 끝난다.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::show_current(app);
        }))
        // 외부 링크(target="_blank")는 opener 플러그인이 기본 브라우저로 연다.
        .plugin(tauri_plugin_opener::init());
    platform::plugins(builder)
        .manage(state::AgentDetection::new())
        .manage(state::HookInstallState::new())
        .manage(state::LevelState::new())
        .manage(state::UsageState::new())
        .manage(state::SelectionState::new())
        .manage(state::ShellEnvState::new())
        .manage(state::WindowSwitch::new())
        .manage(state::RecapVideoState::new())
        .setup(|app| {
            tasks::agent_detection::spawn_startup_detection(app.handle().clone());
            let level_events = tasks::level_tracker::spawn(app.handle().clone());
            let usage_events = tasks::usage_tracker::spawn(app.handle().clone());
            tasks::hook_server::spawn(app.handle().clone(), level_events, usage_events);
            tasks::display_watch::spawn(app.handle().clone());
            // 아이콘을 만들지 못해도 시작 설정 창은 메뉴 막대 아래에 열리므로 앱은 계속 띄운다
            if let Err(error) = tray::create(app.handle()) {
                eprintln!("메뉴 막대 아이콘을 만들지 못했습니다: {error}");
            }
            // 시작 설정 창은 숨긴 채 만들어지므로 메뉴 막대 아이콘이 놓인 뒤 그 아래로 옮겨 보인다
            tauri::async_runtime::spawn(window::onboarding::show_at_startup(app.handle().clone()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app::ping,
            commands::agent::agent_detection,
            commands::agent::redetect_agents,
            commands::hook::hook_installation,
            commands::hook::reinstall_hooks,
            commands::level::level_status,
            commands::level::level_progress,
            commands::login::agent_login_status,
            commands::model::agent_models,
            commands::onboarding::saved_selection,
            commands::onboarding::setup_state,
            commands::onboarding::finish_onboarding,
            commands::recap::create_recap,
            commands::recap::open_recap_video,
            commands::recap::recap_video,
            commands::shell::shell_setup,
            commands::shell::set_shell,
            commands::shell::detect_with_shell,
            commands::usage::usage_status
        ])
        .on_window_event(platform::on_window_event)
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                tasks::hook_server::remove_endpoint();
            }
            platform::on_run_event(app, event);
        });
}
