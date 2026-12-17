//! 메뉴 막대(Windows는 작업 표시줄 알림 영역) 아이콘. 누르면 시작 설정 창을 아이콘 아래에 열고 닫는다. 작은 창으로 넘어간 뒤에도 같다.

use crate::window::onboarding;
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::Manager;

/// 아이콘 id. 시작 설정 창을 둘 자리를 찾을 때 이 id로 아이콘을 찾는다.
pub const ID: &str = "main";

/// 앱 아이콘으로 메뉴 막대 아이콘을 만든다. 메뉴는 없고, 왼쪽 클릭만 받는다.
pub fn create(app: &tauri::AppHandle) -> tauri::Result<TrayIcon> {
    let mut builder = TrayIconBuilder::with_id(ID)
        .tooltip("Namaste World")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(on_event);
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)
}

/// 아이콘 사각형(물리 픽셀). 아이콘이 없거나 OS가 알려 주지 않으면 None이다.
pub fn icon_rect(app: &tauri::AppHandle) -> Option<tauri::Rect> {
    app.tray_by_id(ID)?.rect().ok().flatten()
}

/// 왼쪽 버튼을 뗄 때 시작 설정 창이 보이면 숨기고, 숨어 있거나 없으면 아이콘 아래에 연다.
/// 작은 창으로 넘어간 뒤에도 이 아이콘으로 시작 설정을 다시 열어 에이전트와 모델을 바꿀 수 있다.
fn on_event(tray: &TrayIcon, event: TrayIconEvent) {
    let TrayIconEvent::Click {
        button: MouseButton::Left,
        button_state: MouseButtonState::Up,
        ..
    } = event
    else {
        return;
    };
    let app = tray.app_handle();
    match app.get_webview_window(onboarding::LABEL) {
        Some(popup) if popup.is_visible().unwrap_or(false) => {
            let _ = popup.hide();
        }
        _ => {
            if let Err(error) = onboarding::open(app) {
                eprintln!("시작 설정 창을 열지 못했습니다: {error}");
            }
        }
    }
}
