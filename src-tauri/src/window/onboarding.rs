//! 시작 설정 창(`onboarding`). 제목 표시줄 없이 메뉴 막대 아이콘 바로 아래에 매달린 팝업 모양으로 연다.
//! 앱을 켜면 `tauri.conf.json`의 창 설정대로 만들어지고, 작은 창으로 넘어가면 없어진다. 그 뒤에는 메뉴 막대 아이콘으로 다시 만든다.

use super::main::{desktop, display_of, place, window_rect};
use crate::events::ONBOARDING_SHOWN;
use crate::placement::{anchor_display, below_rect, pick_display, top_corner_rect, Rect};
use crate::platform::LOGICAL_DESKTOP;
use crate::state::{OnboardingShown, WindowSwitch};
use crate::tray;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, WebviewWindow, WebviewWindowBuilder};

/// 시작 설정 창의 label.
pub const LABEL: &str = "onboarding";
/// 시작 설정 창의 논리 크기. `tauri.conf.json`의 창 크기와 같게 둔다.
const SIZE: (f64, f64) = (360.0, 600.0);
/// 메뉴 막대 아이콘과 창 사이의 논리 간격.
const GAP: f64 = 4.0;
/// 아이콘 위치를 모를 때 메뉴 막대와 화면 오른쪽 가장자리에서 띄우는 논리 여백.
const MARGIN: f64 = 8.0;
/// 앱을 켤 때 메뉴 막대 아이콘이 놓이기를 기다리는 최대 시간. 지나면 오른쪽 위에 연다.
const ICON_WAIT: Duration = Duration::from_secs(2);
/// 아이콘이 놓였는지 다시 읽는 간격.
const ICON_POLL: Duration = Duration::from_millis(50);

/// 시작 설정 창이 보이면 숨기고, 숨어 있거나 최소화되어 있거나 없으면 아이콘 아래에 연다.
/// 연달아 누르거나 작은 창으로 넘어가는 중에 눌러도 창을 겹쳐 만들지 않게 창 전환과 같은 잠금을 쓴다.
pub async fn toggle(app: &tauri::AppHandle) -> tauri::Result<()> {
    let switch = app.state::<WindowSwitch>();
    let _guard = switch.0.lock().await;
    match app.get_webview_window(LABEL) {
        // 최소화된 창도 is_visible은 true다
        Some(window)
            if window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false) =>
        {
            window.hide()
        }
        _ => open(app),
    }
}

/// 시작 설정 창을 연다. 작은 창으로 넘어가며 없어졌으면 `tauri.conf.json`의 같은 창 설정으로 다시 만든다.
/// 다시 만든 창도 앱이 보관한 감지 결과와 이번 실행에서 고른 값으로 시작한다.
pub fn open(app: &tauri::AppHandle) -> tauri::Result<()> {
    if app.get_webview_window(LABEL).is_none() {
        let config = app
            .config()
            .app
            .windows
            .iter()
            .find(|window| window.label == LABEL)
            .cloned()
            .ok_or_else(|| {
                tauri::Error::from(std::io::Error::other("시작 설정 창 설정이 없습니다"))
            })?;
        // 설정에서 숨긴 채 만들므로 아래 show가 자리를 잡은 뒤 보인다
        WebviewWindowBuilder::from_config(app, &config)?.build()?;
    }
    show(app)
}

/// 앱을 켤 때 시작 설정 창을 연다. 아이콘은 만든 직후에 메뉴 막대에 놓이지 않아 위치를 알 수 없으므로,
/// 아이콘 아래 자리를 알 때까지 `ICON_WAIT` 동안 기다린 뒤 보인다. 아이콘이 없으면 기다리지 않는다.
pub async fn show_at_startup(app: tauri::AppHandle) {
    let deadline = Instant::now() + ICON_WAIT;
    while app.tray_by_id(tray::ID).is_some()
        && below_icon(&app).is_none()
        && Instant::now() < deadline
    {
        tokio::time::sleep(ICON_POLL).await;
    }
    let _ = show(&app);
}

/// 시작 설정 창을 메뉴 막대 아이콘 아래로 옮긴 뒤 보이고 앞으로 가져온다.
/// 아이콘 위치를 모르면 지금 있는 모니터의 오른쪽 위, 메뉴 막대 아래에 둔다.
/// 모니터 정보를 읽지 못하거나 옮기지 못하면 그 자리에 보인다. 숨은 채 남으면 앱을 쓸 수 없기 때문이다.
pub fn show(app: &tauri::AppHandle) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    app.state::<OnboardingShown>().mark();
    // 최소화된 창은 show와 set_focus만으로 다시 보이지 않는다
    let _ = window.unminimize();
    if let Some(rect) = below_icon(app).or_else(|| top_corner(app, &window)) {
        let _ = place(&window, rect);
    }
    if !window.is_visible().unwrap_or(false) {
        // 보이기 전에 알려 화면이 처음 보일 탭으로 먼저 바뀌게 한다
        let _ = window.emit(ONBOARDING_SHOWN, ());
    }
    window.show()?;
    window.set_focus()
}

/// 메뉴 막대 아이콘 아래 사각형. 아이콘이나 모니터 정보를 읽지 못하면 None이다.
fn below_icon(app: &tauri::AppHandle) -> Option<Rect> {
    let icon = tray::icon_rect(app)?;
    let position = icon.position.to_physical::<i32>(1.0);
    let size = icon.size.to_physical::<u32>(1.0);
    let monitors = app.available_monitors().ok()?;
    let displays: Vec<_> = monitors.iter().map(display_of).collect();
    // 아이콘 사각형에는 그 아이콘이 있는 모니터의 배율이 곱해져 있다
    let divisors: Vec<_> = monitors
        .iter()
        .map(|monitor| {
            if LOGICAL_DESKTOP {
                monitor.scale_factor()
            } else {
                1.0
            }
        })
        .collect();
    let physical = Rect {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    };
    let (index, anchor) = anchor_display(&displays, &divisors, physical)?;
    Some(below_rect(&displays[index], anchor, SIZE, GAP))
}

/// 창이 지금 있는 모니터의 오른쪽 위 사각형. 모니터 정보를 읽지 못하면 None이다.
fn top_corner(app: &tauri::AppHandle, window: &WebviewWindow) -> Option<Rect> {
    let (displays, primary) = desktop(app)?;
    let index = pick_display(&displays, window_rect(window)?, primary)?;
    Some(top_corner_rect(&displays[index], SIZE, MARGIN))
}
