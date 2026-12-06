//! 영상 창(`recap`). 작은 창 옆에 하루 정리 영상을 띄운다. 닫으면 작은 창에 알린다.

use super::main;
use crate::events::RECAP_CLOSED;
use crate::placement::{beside_rect, pick_display};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

/// 영상 창의 label.
pub const LABEL: &str = "recap";
/// 영상 창의 논리 크기. 16:9 화면 아래에 진행 막대가 들어간다.
const SIZE: (f64, f64) = (560.0, 340.0);
/// 작은 창과 띄우는 논리 간격.
const GAP: f64 = 12.0;

/// 영상 창을 작은 창 옆에 열고 앞으로 가져온다. 이미 있으면 다시 옆으로 옮겨 보인다.
pub fn open(app: &tauri::AppHandle) -> tauri::Result<()> {
    let window = match app.get_webview_window(LABEL) {
        Some(window) => window,
        None => {
            let window =
                WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("recap.html".into()))
                    .title("하루 정리")
                    .inner_size(SIZE.0, SIZE.1)
                    .min_inner_size(320.0, 200.0)
                    .always_on_top(true)
                    .visible(false)
                    .build()?;
            // macOS는 닫기를 숨기기로 바꾸고 Windows는 창을 없애므로 닫기 요청 자체를 알린다
            let handle = app.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { .. } = event {
                    let _ = handle.emit_to(main::LABEL, RECAP_CLOSED, ());
                }
            });
            window
        }
    };
    // 자리를 잡지 못해도 OS가 정한 자리에 보인다
    if let Some(rect) = beside_main(app) {
        let _ = main::place(&window, rect);
    }
    window.show()?;
    window.set_focus()
}

/// 작은 창 옆 사각형. 작은 창이나 모니터를 읽지 못하면 None이다.
fn beside_main(app: &tauri::AppHandle) -> Option<crate::placement::Rect> {
    let anchor = app
        .get_webview_window(main::LABEL)
        .and_then(|window| main::window_rect(&window))?;
    let (displays, primary) = main::desktop(app)?;
    let index = pick_display(&displays, anchor, primary)?;
    Some(beside_rect(&displays[index], anchor, SIZE, GAP))
}
