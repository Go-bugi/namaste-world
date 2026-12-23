//! 메뉴 막대(Windows는 작업 표시줄 알림 영역) 아이콘. 누르면 시작 설정 창을 아이콘 아래에 열고 닫는다. 작은 창으로 넘어간 뒤에도 같다.
//! 오른쪽 버튼으로 누르면 종료 메뉴가 나온다.

use crate::window::onboarding;
use tauri::menu::{Menu, MenuEvent, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};

/// 아이콘 id. 시작 설정 창을 둘 자리를 찾을 때 이 id로 아이콘을 찾는다.
pub const ID: &str = "main";
/// 종료 항목 id. 메뉴 이벤트를 이 id로 가린다.
const QUIT_ID: &str = "tray-quit";

/// 앱 아이콘으로 메뉴 막대 아이콘을 만든다. 왼쪽 클릭은 시작 설정 창을 여닫고, 오른쪽 클릭은 종료 메뉴를 보인다(FR-TRAY-003).
pub fn create(app: &tauri::AppHandle) -> tauri::Result<TrayIcon> {
    let mut builder = TrayIconBuilder::with_id(ID)
        .tooltip("Namaste World")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(on_event);
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    // 메뉴를 만들지 못해도 아이콘은 둔다. 아이콘이 없으면 시작 설정을 다시 열 수 없다
    match quit_menu(app) {
        Ok(menu) => builder = builder.menu(&menu).on_menu_event(on_menu_event),
        Err(error) => eprintln!("메뉴 막대 아이콘의 메뉴를 만들지 못했습니다: {error}"),
    }
    builder.build(app)
}

fn quit_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let quit = MenuItem::with_id(app, QUIT_ID, "종료", true, None::<&str>)?;
    Menu::with_items(app, &[&quit])
}

/// 종료 항목을 고르면 앱을 끝낸다. 앱의 다른 메뉴 이벤트도 들어오므로 id를 확인한다.
fn on_menu_event(app: &tauri::AppHandle, event: MenuEvent) {
    if event.id() == QUIT_ID {
        app.exit(0);
    }
}

/// 아이콘 사각형(물리 픽셀). 아이콘이 없거나 OS가 알려 주지 않으면 None이다.
pub fn icon_rect(app: &tauri::AppHandle) -> Option<tauri::Rect> {
    app.tray_by_id(ID)?.rect().ok().flatten()
}

/// 왼쪽 버튼을 뗄 때 시작 설정 창을 열거나 숨긴다(FR-TRAY-002).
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
    // Windows에서는 이벤트 처리 중에 창을 만들면 멈출 수 있어 다른 작업에서 연다
    let app = tray.app_handle().clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = onboarding::toggle(&app).await {
            eprintln!("시작 설정 창을 열거나 숨기지 못했습니다: {error}");
        }
    });
}
