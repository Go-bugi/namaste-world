//! 창을 어느 모니터의 어디에 둘지 정한다. IO가 없어 Tauri 없이 테스트한다.
//! 좌표는 모두 물리 픽셀이고, 배율은 모니터마다 다르다.

use crate::login::domain::model::LoginStatus;

/// 물리 픽셀 사각형. `x`, `y`는 왼쪽 위 모서리다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// 모니터 하나. `work_area`는 작업 표시줄, 독, 메뉴 막대를 뺀 영역이다.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Display {
    pub bounds: Rect,
    pub work_area: Rect,
    pub scale: f64,
}

/// 창 사각형의 중심이 들어 있는 모니터의 번호. 없으면 primary(주 모니터 번호). primary도 None이면 0. displays가 비면 None.
pub fn pick_display(displays: &[Display], window: Rect, primary: Option<usize>) -> Option<usize> {
    if displays.is_empty() {
        return None;
    }
    let (center_x, center_y) = center(window);
    displays
        .iter()
        .position(|display| contains(display.bounds, center_x, center_y))
        .or(primary.filter(|index| *index < displays.len()))
        .or(Some(0))
}

fn contains(rect: Rect, x: i64, y: i64) -> bool {
    let left = i64::from(rect.x);
    let top = i64::from(rect.y);
    (left..left + i64::from(rect.width)).contains(&x)
        && (top..top + i64::from(rect.height)).contains(&y)
}

/// 논리 크기 `size`의 창을 그 모니터 작업 영역의 오른쪽 아래에, 논리 여백 `margin`만큼 띄워 둘 물리 사각형.
/// 크기와 여백은 그 모니터 배율을 곱하고 반올림한다. 가로와 세로는 따로 정한다.
/// 한 축의 창 크기가 작업 영역보다 크면 그 축만 작업 영역 크기로 줄이고, 여백은 그 축에 남는 만큼만(0~margin×배율) 둔다.
/// 결과는 항상 작업 영역 안에 있다.
pub fn corner_rect(display: &Display, size: (f64, f64), margin: f64) -> Rect {
    let area = display.work_area;
    let (x, width) = far_edge(area.x, area.width, size.0, margin, display.scale);
    let (y, height) = far_edge(area.y, area.height, size.1, margin, display.scale);
    Rect {
        x,
        y,
        width,
        height,
    }
}

/// 논리 크기 `size`의 창을 그 모니터 작업 영역의 오른쪽 위에, 논리 여백 `margin`만큼 띄워 둘 물리 사각형.
/// macOS 메뉴 막대 바로 아래에 내려온 패널처럼 보이게 둘 때 쓴다. 크기, 여백, 줄이는 규칙은 `corner_rect`와 같다.
pub fn top_corner_rect(display: &Display, size: (f64, f64), margin: f64) -> Rect {
    let area = display.work_area;
    let (x, width) = far_edge(area.x, area.width, size.0, margin, display.scale);
    let (y, height) = near_edge(area.y, area.height, size.1, margin, display.scale);
    Rect {
        x,
        y,
        width,
        height,
    }
}

/// 한 축에서 작업 영역 끝 쪽에 붙인 창의 시작 좌표와 길이.
fn far_edge(start: i32, length: u32, size: f64, margin: f64, scale: f64) -> (i32, u32) {
    let (window, gap) = fit(length, size, margin, scale);
    let offset = u64::from(length) - window - gap;
    ((i64::from(start) + offset as i64) as i32, window as u32)
}

/// 한 축에서 작업 영역 시작 쪽에 붙인 창의 시작 좌표와 길이.
fn near_edge(start: i32, length: u32, size: f64, margin: f64, scale: f64) -> (i32, u32) {
    let (window, gap) = fit(length, size, margin, scale);
    ((i64::from(start) + gap as i64) as i32, window as u32)
}

/// 한 축의 물리 창 길이와 여백. 창은 작업 영역 길이를 넘지 않고, 여백은 남는 만큼만 둔다.
fn fit(length: u32, size: f64, margin: f64, scale: f64) -> (u64, u64) {
    let physical = |value: f64| (value * scale).round().max(0.0) as u64;
    let length = u64::from(length);
    let window = physical(size).min(length);
    (window, physical(margin).min(length - window))
}

/// 창이 보이는 화면을 벗어났으면 옮길 사각형, 벗어나지 않았으면 None.
/// 창 중심이 어느 모니터의 작업 영역 안에라도 있으면 None이다(`pick_display`와 달리 `bounds`가 아니라 작업 영역을 본다).
/// 아니면 주 모니터(`primary`, None이거나 범위 밖이면 0번)에 `corner_rect`를 적용한 사각형이다. displays가 비면 None.
pub fn relocation(
    displays: &[Display],
    window: Rect,
    primary: Option<usize>,
    size: (f64, f64),
    margin: f64,
) -> Option<Rect> {
    let (center_x, center_y) = center(window);
    if displays
        .iter()
        .any(|display| contains(display.work_area, center_x, center_y))
    {
        return None;
    }
    let target = primary
        .and_then(|index| displays.get(index))
        .or_else(|| displays.first())?;
    Some(corner_rect(target, size, margin))
}

fn center(rect: Rect) -> (i64, i64) {
    (
        i64::from(rect.x) + i64::from(rect.width) / 2,
        i64::from(rect.y) + i64::from(rect.height) / 2,
    )
}

/// 앱을 다시 불러낼 때 보일 창. 작은 창이 있으면 "main", 없으면 "onboarding".
pub fn window_to_show(main_exists: bool) -> &'static str {
    if main_exists {
        "main"
    } else {
        "onboarding"
    }
}

/// 앱을 켤 때 열 창. `login`은 저장한 에이전트의 로그인 확인 결과이고, 저장한 선택이 없거나 읽을 수 없으면 None이다.
/// 로그인됨(방식은 상관없음)이면 "main", 로그인 안 됨, 확인 실패, None이면 "onboarding"(FR-START-001).
pub fn startup_window(login: Option<&LoginStatus>) -> &'static str {
    window_to_show(matches!(login, Some(LoginStatus::LoggedIn { .. })))
}

/// 사용자가 `label` 창을 닫았을 때 앱을 끝내야 하는가. 창을 닫으면 숨기기만 하는 macOS에서는 쓰지 않는다.
/// 작은 창이면 다른 창이 남아 있어도 true다(FR-WINDOW-007).
pub fn quits_when_closed(label: &str) -> bool {
    label == "main"
}

/// `anchor` 창 옆에 둘 `size`(논리 크기) 창의 사각형. `display`는 anchor가 있는 모니터다.
/// 왼쪽에 `gap`만큼 띄워 두고, 왼쪽에 자리가 없으면 오른쪽에 둔다. 아래쪽은 anchor와 맞춘다.
/// 작업 영역보다 크면 작업 영역 크기로 줄이고, 작업 영역을 벗어나지 않게 민다.
pub fn beside_rect(display: &Display, anchor: Rect, size: (f64, f64), gap: f64) -> Rect {
    let area = display.work_area;
    let physical = |value: f64| (value * display.scale).round().max(0.0) as i64;
    let width = physical(size.0).min(i64::from(area.width));
    let height = physical(size.1).min(i64::from(area.height));
    let gap = physical(gap);
    let (left, top) = (i64::from(area.x), i64::from(area.y));
    let right = left + i64::from(area.width);
    let bottom = top + i64::from(area.height);
    let before = i64::from(anchor.x) - gap - width;
    let after = i64::from(anchor.x) + i64::from(anchor.width) + gap;
    let x = if before >= left { before } else { after };
    let y = i64::from(anchor.y) + i64::from(anchor.height) - height;
    Rect {
        x: x.clamp(left, right - width) as i32,
        y: y.clamp(top, bottom - height) as i32,
        width: width as u32,
        height: height as u32,
    }
}

/// 메뉴 막대(작업 표시줄) 아이콘이 있는 모니터 번호와, 배치 계산 좌표계로 바꾼 아이콘 사각형.
/// `icon`은 물리 픽셀이고 그 아이콘이 있는 모니터의 배율이 곱해져 있다. `divisors[i]`로 나눈 아이콘의 중심이
/// `displays[i].bounds` 안에 드는 첫 모니터를 고른다. 논리 좌표계(macOS)면 divisor가 그 모니터 배율이고, 물리 좌표계(Windows)면 1이다.
/// 어느 모니터에도 들지 않거나, 너비나 높이가 0이면(앱을 켠 직후 아직 메뉴 막대에 놓이지 않은 아이콘) None.
pub fn anchor_display(displays: &[Display], divisors: &[f64], icon: Rect) -> Option<(usize, Rect)> {
    if icon.width == 0 || icon.height == 0 {
        return None;
    }
    displays
        .iter()
        .zip(divisors)
        .enumerate()
        .find_map(|(index, (display, divisor))| {
            let scale = |value: f64| (value / divisor).round();
            let converted = Rect {
                x: scale(f64::from(icon.x)) as i32,
                y: scale(f64::from(icon.y)) as i32,
                width: scale(f64::from(icon.width)) as u32,
                height: scale(f64::from(icon.height)) as u32,
            };
            let (x, y) = center(converted);
            contains(display.bounds, x, y).then_some((index, converted))
        })
}

/// 아이콘(`icon`) 바로 아래에 `gap`만큼 띄워 매단 `size`(논리 크기) 창의 사각형. 가로는 아이콘 가운데에 맞춘다.
/// 아래에 자리가 없으면(작업 표시줄이 아래에 있는 Windows) 아이콘 위에 둔다.
/// 작업 영역보다 크면 작업 영역 크기로 줄이고, 작업 영역을 벗어나지 않게 민다.
pub fn below_rect(display: &Display, icon: Rect, size: (f64, f64), gap: f64) -> Rect {
    let area = display.work_area;
    let physical = |value: f64| (value * display.scale).round().max(0.0) as i64;
    let width = physical(size.0).min(i64::from(area.width));
    let height = physical(size.1).min(i64::from(area.height));
    let gap = physical(gap);
    let (left, top) = (i64::from(area.x), i64::from(area.y));
    let right = left + i64::from(area.width);
    let bottom = top + i64::from(area.height);
    let (center_x, _) = center(icon);
    let below = i64::from(icon.y) + i64::from(icon.height) + gap;
    let above = i64::from(icon.y) - gap - height;
    let y = if below + height <= bottom {
        below
    } else if above >= top {
        above
    } else {
        below
    };
    Rect {
        x: (center_x - width / 2).clamp(left, right - width) as i32,
        y: y.clamp(top, bottom - height) as i32,
        width: width as u32,
        height: height as u32,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    const SIZE: (f64, f64) = (320.0, 320.0);
    const MARGIN: f64 = 16.0;

    fn rect(x: i32, y: i32, width: u32, height: u32) -> Rect {
        Rect {
            x,
            y,
            width,
            height,
        }
    }

    fn display(bounds: Rect, work_area: Rect, scale: f64) -> Display {
        Display {
            bounds,
            work_area,
            scale,
        }
    }

    /// 주 모니터(왼쪽, 0번)와 보조 모니터(오른쪽, 1번)
    fn two_displays() -> Vec<Display> {
        vec![
            display(rect(0, 0, 1920, 1080), rect(0, 0, 1920, 1040), 1.0),
            display(rect(1920, 0, 2560, 1440), rect(1920, 0, 2560, 1400), 1.0),
        ]
    }

    #[test]
    fn fr_window_003_window_on_secondary_display_picks_it() {
        let window = rect(2400, 300, 720, 560);

        assert_eq!(pick_display(&two_displays(), window, Some(0)), Some(1));
    }

    #[test]
    fn fr_window_003_window_on_primary_display_picks_it() {
        let window = rect(600, 260, 720, 560);

        assert_eq!(pick_display(&two_displays(), window, Some(0)), Some(0));
    }

    #[test]
    fn fr_window_003_window_across_two_displays_picks_the_one_with_center() {
        // 중심 x = 1700 + 360 = 2060, 오른쪽 모니터 안
        let window = rect(1700, 200, 720, 560);

        assert_eq!(pick_display(&two_displays(), window, Some(0)), Some(1));
    }

    #[test]
    fn fr_window_003_center_outside_all_displays_uses_primary() {
        let window = rect(-5000, -5000, 720, 560);

        assert_eq!(pick_display(&two_displays(), window, Some(1)), Some(1));
    }

    #[test]
    fn fr_window_003_no_primary_known_uses_first_display() {
        let window = rect(-5000, -5000, 720, 560);

        assert_eq!(pick_display(&two_displays(), window, None), Some(0));
    }

    #[test]
    fn fr_window_003_no_displays_is_none() {
        assert_eq!(pick_display(&[], rect(0, 0, 720, 560), Some(0)), None);
    }

    #[test]
    fn fr_window_003_window_on_display_left_of_primary_picks_it() {
        let displays = vec![
            display(rect(0, 0, 1920, 1080), rect(0, 0, 1920, 1040), 1.0),
            display(rect(-1920, 0, 1920, 1080), rect(-1920, 0, 1920, 1040), 1.0),
        ];

        assert_eq!(
            pick_display(&displays, rect(-1200, 200, 720, 560), Some(0)),
            Some(1)
        );
    }

    #[test]
    fn fr_window_003_corner_is_bottom_right_of_work_area_with_margin() {
        let d = display(rect(0, 0, 1920, 1080), rect(0, 0, 1920, 1040), 1.0);

        // x = 1920 - 16 - 320, y = 1040 - 16 - 320
        assert_eq!(corner_rect(&d, SIZE, MARGIN), rect(1584, 704, 320, 320));
    }

    #[test]
    fn fr_window_003_corner_on_secondary_display_uses_its_work_area() {
        let d = two_displays()[1];

        // x = 1920 + 2560 - 16 - 320, y = 1400 - 16 - 320
        assert_eq!(corner_rect(&d, SIZE, MARGIN), rect(4144, 1064, 320, 320));
    }

    #[test]
    fn fr_window_005_taskbar_at_bottom_keeps_window_above_it() {
        // 작업 표시줄 48px이 아래에 있음
        let d = display(rect(0, 0, 1920, 1080), rect(0, 0, 1920, 1032), 1.0);

        let got = corner_rect(&d, SIZE, MARGIN);

        assert_eq!(got.y + got.height as i32, 1032 - 16);
    }

    #[test]
    fn fr_window_005_dock_on_right_keeps_window_left_of_it() {
        // 메뉴 막대 25px이 위에, 독 80px이 오른쪽에 있음
        let d = display(rect(0, 0, 1440, 900), rect(0, 25, 1360, 875), 1.0);

        let got = corner_rect(&d, SIZE, MARGIN);

        assert_eq!(got, rect(1360 - 16 - 320, 25 + 875 - 16 - 320, 320, 320));
    }

    #[test]
    fn fr_window_004_scale_multiplies_size_and_margin() {
        // 200%: 크기 640, 여백 32
        let d = display(rect(0, 0, 3840, 2160), rect(0, 50, 3840, 2010), 2.0);

        // x = 3840 - 32 - 640, y = 50 + 2010 - 32 - 640
        assert_eq!(corner_rect(&d, SIZE, MARGIN), rect(3168, 1388, 640, 640));
    }

    #[test]
    fn fr_window_004_fractional_scale() {
        // 150%: 크기 480, 여백 24
        let d = display(rect(1920, 0, 2880, 1620), rect(1920, 0, 2880, 1560), 1.5);

        // x = 1920 + 2880 - 24 - 480, y = 1560 - 24 - 480
        assert_eq!(corner_rect(&d, SIZE, MARGIN), rect(4296, 1056, 480, 480));
    }

    #[test]
    fn fr_window_005_window_larger_than_work_area_shrinks_to_it() {
        let d = display(rect(0, 0, 300, 300), rect(0, 20, 300, 260), 1.0);

        assert_eq!(corner_rect(&d, SIZE, MARGIN), rect(0, 20, 300, 260));
    }

    #[test]
    fn fr_window_005_only_height_too_large_shrinks_height_only() {
        let d = display(rect(0, 0, 1920, 300), rect(0, 0, 1920, 300), 1.0);

        // 가로는 그대로 여백 16, 세로는 작업 영역 높이에 여백 0
        assert_eq!(corner_rect(&d, SIZE, MARGIN), rect(1584, 0, 320, 300));
    }

    #[test]
    fn fr_window_005_only_width_too_large_shrinks_width_only() {
        let d = display(rect(100, 0, 300, 1080), rect(100, 0, 300, 1040), 1.0);

        // x = 100, 너비 300 / y = 1040 - 16 - 320
        assert_eq!(corner_rect(&d, SIZE, MARGIN), rect(100, 704, 300, 320));
    }

    #[test]
    fn fr_window_005_margin_keeps_only_remaining_space() {
        // 세로로 남는 공간은 330 - 320 = 10이라 여백도 10만 둔다
        let d = display(rect(0, 0, 1920, 330), rect(0, 0, 1920, 330), 1.0);

        assert_eq!(corner_rect(&d, SIZE, MARGIN), rect(1584, 0, 320, 320));
    }

    #[test]
    fn fr_window_004_scaled_margin_rounds_up_from_half() {
        // 110%: 크기 320 × 1.1 = 352, 여백 16 × 1.1 = 17.6 → 18
        let d = display(rect(0, 0, 1920, 1080), rect(0, 0, 1920, 1040), 1.1);

        // x = 1920 - 18 - 352, y = 1040 - 18 - 352
        assert_eq!(corner_rect(&d, SIZE, MARGIN), rect(1550, 670, 352, 352));
    }

    #[test]
    fn fr_window_004_scaled_margin_rounds_down_below_half() {
        // 115%: 크기 320 × 1.15 = 368, 여백 16 × 1.15 = 18.4 → 18
        let d = display(rect(0, 0, 1920, 1080), rect(0, 0, 1920, 1040), 1.15);

        // x = 1920 - 18 - 368, y = 1040 - 18 - 368
        assert_eq!(corner_rect(&d, SIZE, MARGIN), rect(1534, 654, 368, 368));
    }

    fn display_strategy() -> impl Strategy<Value = Display> {
        (
            -4000i32..4000,
            -4000i32..4000,
            1u32..4000,
            1u32..4000,
            prop_oneof![
                Just(1.0),
                Just(1.25),
                Just(1.5),
                Just(1.75),
                Just(2.0),
                Just(3.0)
            ],
        )
            .prop_map(|(x, y, width, height, scale)| {
                let area = rect(x, y, width, height);
                display(area, area, scale)
            })
    }

    proptest! {
        #[test]
        fn fr_window_005_result_is_always_inside_work_area(
            d in display_strategy(),
            width in 1.0f64..2000.0,
            height in 1.0f64..2000.0,
            margin in 0.0f64..64.0,
        ) {
            let got = corner_rect(&d, (width, height), margin);
            let wa = d.work_area;

            prop_assert!(got.x >= wa.x);
            prop_assert!(got.y >= wa.y);
            prop_assert!(got.x as i64 + got.width as i64 <= wa.x as i64 + wa.width as i64);
            prop_assert!(got.y as i64 + got.height as i64 <= wa.y as i64 + wa.height as i64);
        }

        #[test]
        fn fr_window_004_logical_size_is_same_on_any_scale(
            scale in prop_oneof![Just(1.0), Just(1.25), Just(1.5), Just(2.0), Just(3.0)],
            x in -4000i32..4000,
            y in -4000i32..4000,
        ) {
            let area = rect(x, y, 3840, 2160);
            let got = corner_rect(&display(area, area, scale), SIZE, MARGIN);

            prop_assert_eq!(got.width as f64 / scale, 320.0);
            prop_assert_eq!(got.height as f64 / scale, 320.0);
            prop_assert_eq!((x as i64 + 3840 - (got.x as i64 + got.width as i64)) as f64 / scale, 16.0);
        }

        #[test]
        fn top_corner_result_is_always_inside_work_area(
            d in display_strategy(),
            width in 1.0f64..2000.0,
            height in 1.0f64..2000.0,
            margin in 0.0f64..64.0,
        ) {
            let got = top_corner_rect(&d, (width, height), margin);
            let wa = d.work_area;

            prop_assert!(got.x >= wa.x);
            prop_assert!(got.y >= wa.y);
            prop_assert!(got.x as i64 + got.width as i64 <= wa.x as i64 + wa.width as i64);
            prop_assert!(got.y as i64 + got.height as i64 <= wa.y as i64 + wa.height as i64);
        }
    }

    const PANEL: (f64, f64) = (360.0, 600.0);
    const PANEL_MARGIN: f64 = 8.0;

    #[test]
    fn top_corner_is_right_below_menu_bar() {
        // 메뉴 막대 25px이 위에 있음
        let d = display(rect(0, 0, 1440, 900), rect(0, 25, 1440, 875), 1.0);

        // x = 1440 - 8 - 360, y = 25 + 8
        assert_eq!(
            top_corner_rect(&d, PANEL, PANEL_MARGIN),
            rect(1072, 33, 360, 600)
        );
    }

    #[test]
    fn top_corner_on_secondary_display_uses_its_work_area() {
        let d = display(
            rect(1440, -200, 2560, 1440),
            rect(1440, -175, 2560, 1415),
            1.0,
        );

        assert_eq!(
            top_corner_rect(&d, PANEL, PANEL_MARGIN),
            rect(1440 + 2560 - 8 - 360, -175 + 8, 360, 600)
        );
    }

    #[test]
    fn top_corner_scale_multiplies_size_and_margin() {
        // 200%: 크기 720×1200, 여백 16
        let d = display(rect(0, 0, 3024, 1964), rect(0, 74, 3024, 1890), 2.0);

        assert_eq!(
            top_corner_rect(&d, PANEL, PANEL_MARGIN),
            rect(3024 - 16 - 720, 74 + 16, 720, 1200)
        );
    }

    #[test]
    fn top_corner_too_tall_shrinks_height_and_keeps_only_remaining_margin() {
        let d = display(rect(0, 0, 1280, 620), rect(0, 25, 1280, 595), 1.0);

        assert_eq!(
            top_corner_rect(&d, PANEL, PANEL_MARGIN),
            rect(1280 - 8 - 360, 25, 360, 595)
        );
    }

    #[test]
    fn top_corner_short_area_keeps_only_remaining_margin() {
        let d = display(rect(0, 0, 1280, 630), rect(0, 25, 1280, 605), 1.0);

        // 남는 높이 5px만 위에 띄운다
        assert_eq!(
            top_corner_rect(&d, PANEL, PANEL_MARGIN),
            rect(1280 - 8 - 360, 30, 360, 600)
        );
    }

    #[test]
    fn fr_window_006_small_window_exists_shows_main() {
        assert_eq!(window_to_show(true), "main");
    }

    #[test]
    fn fr_window_006_before_switch_shows_onboarding() {
        assert_eq!(window_to_show(false), "onboarding");
    }
}

#[cfg(test)]
mod relocation_tests {
    use super::*;
    use proptest::prelude::*;

    const SIZE: (f64, f64) = (320.0, 320.0);
    const MARGIN: f64 = 16.0;

    fn rect(x: i32, y: i32, width: u32, height: u32) -> Rect {
        Rect {
            x,
            y,
            width,
            height,
        }
    }

    fn display(bounds: Rect, work_area: Rect, scale: f64) -> Display {
        Display {
            bounds,
            work_area,
            scale,
        }
    }

    fn primary() -> Display {
        display(rect(0, 0, 1920, 1080), rect(0, 25, 1920, 1015), 1.0)
    }

    fn secondary() -> Display {
        display(rect(1920, 0, 2560, 1440), rect(1920, 0, 2560, 1400), 1.0)
    }

    /// 주 모니터 작업 영역의 오른쪽 아래 구석: x = 1920 - 16 - 320, y = 25 + 1015 - 16 - 320
    fn primary_corner() -> Rect {
        rect(1584, 704, 320, 320)
    }

    #[test]
    fn fr_window_006_window_moved_to_top_left_stays() {
        let window = rect(40, 60, 320, 320);

        assert_eq!(
            relocation(&[primary(), secondary()], window, Some(0), SIZE, MARGIN),
            None
        );
    }

    #[test]
    fn fr_window_006_secondary_removed_while_hidden_moves_to_primary_corner() {
        let window = rect(3000, 500, 320, 320);

        assert_eq!(
            relocation(&[primary()], window, Some(0), SIZE, MARGIN),
            Some(primary_corner())
        );
    }

    #[test]
    fn fr_window_010_window_on_connected_secondary_stays() {
        let window = rect(3000, 500, 320, 320);

        assert_eq!(
            relocation(&[primary(), secondary()], window, Some(0), SIZE, MARGIN),
            None
        );
    }

    #[test]
    fn fr_window_010_window_on_removed_secondary_moves_to_primary_corner() {
        let window = rect(4144, 1064, 320, 320);

        assert_eq!(
            relocation(&[primary()], window, Some(0), SIZE, MARGIN),
            Some(primary_corner())
        );
    }

    #[test]
    fn fr_window_010_other_display_removed_keeps_window_on_primary() {
        let window = rect(600, 300, 320, 320);

        assert_eq!(
            relocation(&[primary()], window, Some(0), SIZE, MARGIN),
            None
        );
    }

    #[test]
    fn fr_window_010_lower_resolution_pushes_center_out_moves_to_corner() {
        // 3840x2160에서 오른쪽 아래 구석에 있던 창을, 1280x720으로 낮춘 주 모니터에서 확인한다
        let lowered = display(rect(0, 0, 1280, 720), rect(0, 25, 1280, 695), 1.0);
        let window = rect(3504, 1784, 320, 320);

        // x = 1280 - 16 - 320, y = 25 + 695 - 16 - 320
        assert_eq!(
            relocation(&[lowered], window, Some(0), SIZE, MARGIN),
            Some(rect(944, 384, 320, 320))
        );
    }

    #[test]
    fn fr_window_010_rearranged_secondary_leaves_window_nowhere_moves_to_corner() {
        // 보조 모니터를 주 모니터 왼쪽으로 옮겨 창 중심(3160, 660)이 어느 모니터에도 없다
        let moved = display(rect(-2560, 0, 2560, 1440), rect(-2560, 0, 2560, 1400), 1.0);
        let window = rect(3000, 500, 320, 320);

        assert_eq!(
            relocation(&[primary(), moved], window, Some(0), SIZE, MARGIN),
            Some(primary_corner())
        );
    }

    #[test]
    fn fr_window_010_center_in_bounds_but_outside_work_area_moves() {
        // 중심 (1000, 10)은 메뉴 막대(작업 영역 위 25px) 안에 있다
        let window = rect(840, -150, 320, 320);

        assert_eq!(
            relocation(&[primary()], window, Some(0), SIZE, MARGIN),
            Some(primary_corner())
        );
    }

    #[test]
    fn fr_window_010_center_on_work_area_left_top_edge_stays() {
        // 중심 = (0 + 160, 25) - 작업 영역의 왼쪽 위 끝은 포함한다
        let window = rect(-160, -135, 320, 320);

        assert_eq!(
            relocation(&[primary()], window, Some(0), SIZE, MARGIN),
            None
        );
    }

    #[test]
    fn fr_window_010_center_on_work_area_right_edge_moves() {
        // 중심 x = 1760 + 160 = 1920 - 작업 영역의 오른쪽 끝은 포함하지 않는다
        let window = rect(1760, 300, 320, 320);

        assert_eq!(
            relocation(&[primary()], window, Some(0), SIZE, MARGIN),
            Some(primary_corner())
        );
    }

    #[test]
    fn fr_window_010_center_on_work_area_bottom_edge_moves() {
        // 중심 y = 880 + 160 = 1040 = 25 + 1015 - 작업 영역의 아래 끝은 포함하지 않는다
        let window = rect(600, 880, 320, 320);

        assert_eq!(
            relocation(&[primary()], window, Some(0), SIZE, MARGIN),
            Some(primary_corner())
        );
    }

    #[test]
    fn fr_window_010_uses_primary_index_for_corner() {
        let displays = [secondary(), primary()];
        let window = rect(-5000, -5000, 320, 320);

        assert_eq!(
            relocation(&displays, window, Some(1), SIZE, MARGIN),
            Some(primary_corner())
        );
    }

    #[test]
    fn fr_window_010_unknown_primary_uses_first_display() {
        let window = rect(-5000, -5000, 320, 320);

        assert_eq!(
            relocation(&[primary(), secondary()], window, None, SIZE, MARGIN),
            Some(primary_corner())
        );
    }

    #[test]
    fn fr_window_010_out_of_range_primary_uses_first_display() {
        let window = rect(-5000, -5000, 320, 320);

        assert_eq!(
            relocation(&[primary(), secondary()], window, Some(5), SIZE, MARGIN),
            Some(primary_corner())
        );
    }

    #[test]
    fn fr_window_010_no_displays_is_none() {
        assert_eq!(
            relocation(&[], rect(0, 0, 320, 320), Some(0), SIZE, MARGIN),
            None
        );
    }

    #[test]
    fn fr_window_010_keeps_logical_size_on_scaled_primary() {
        // 200%: 크기 640, 여백 32
        let scaled = display(rect(0, 0, 3840, 2160), rect(0, 50, 3840, 2010), 2.0);
        let window = rect(-5000, -5000, 320, 320);

        // x = 3840 - 32 - 640, y = 50 + 2010 - 32 - 640
        assert_eq!(
            relocation(&[scaled], window, Some(0), SIZE, MARGIN),
            Some(rect(3168, 1388, 640, 640))
        );
    }

    #[test]
    fn fr_window_010_relocated_rect_equals_corner_rect_of_primary() {
        let displays = [secondary(), primary()];
        let window = rect(-5000, -5000, 320, 320);

        assert_eq!(
            relocation(&displays, window, Some(1), SIZE, MARGIN),
            Some(corner_rect(&displays[1], SIZE, MARGIN))
        );
    }

    fn display_strategy() -> impl Strategy<Value = Display> {
        (
            -4000i32..4000,
            -4000i32..4000,
            1u32..4000,
            1u32..4000,
            0u32..100,
            prop_oneof![Just(1.0), Just(1.25), Just(1.5), Just(2.0), Just(3.0)],
        )
            .prop_map(|(x, y, width, height, inset, scale)| {
                let bounds = rect(x, y, width, height);
                let inset = inset.min(height - 1);
                let work_area = rect(x, y + inset as i32, width, height - inset);
                display(bounds, work_area, scale)
            })
    }

    fn window_strategy() -> impl Strategy<Value = Rect> {
        (-9000i32..9000, -9000i32..9000, 1u32..2000, 1u32..2000)
            .prop_map(|(x, y, width, height)| rect(x, y, width, height))
    }

    fn center_in_some_work_area(displays: &[Display], window: Rect) -> bool {
        let cx = i64::from(window.x) + i64::from(window.width) / 2;
        let cy = i64::from(window.y) + i64::from(window.height) / 2;
        displays.iter().any(|d| {
            let a = d.work_area;
            (i64::from(a.x)..i64::from(a.x) + i64::from(a.width)).contains(&cx)
                && (i64::from(a.y)..i64::from(a.y) + i64::from(a.height)).contains(&cy)
        })
    }

    proptest! {
        #[test]
        fn fr_window_010_moves_only_when_center_is_outside_every_work_area(
            displays in prop::collection::vec(display_strategy(), 1..4),
            window in window_strategy(),
            primary_index in prop::option::of(0usize..5),
        ) {
            let got = relocation(&displays, window, primary_index, SIZE, MARGIN);

            prop_assert_eq!(got.is_none(), center_in_some_work_area(&displays, window));
        }

        #[test]
        fn fr_window_010_moved_rect_is_primary_corner(
            displays in prop::collection::vec(display_strategy(), 1..4),
            window in window_strategy(),
            primary_index in prop::option::of(0usize..5),
        ) {
            let index = primary_index.filter(|i| *i < displays.len()).unwrap_or(0);

            if let Some(got) = relocation(&displays, window, primary_index, SIZE, MARGIN) {
                prop_assert_eq!(got, corner_rect(&displays[index], SIZE, MARGIN));
            }
        }

        #[test]
        fn fr_window_010_moved_window_needs_no_further_move(
            displays in prop::collection::vec(display_strategy(), 1..4),
            window in window_strategy(),
            primary_index in prop::option::of(0usize..5),
        ) {
            if let Some(moved) = relocation(&displays, window, primary_index, SIZE, MARGIN) {
                prop_assert_eq!(relocation(&displays, moved, primary_index, SIZE, MARGIN), None);
            }
        }
    }
}

#[cfg(test)]
mod beside_tests {
    use super::*;

    fn screen(scale: f64) -> Display {
        let area = Rect {
            x: 0,
            y: 25,
            width: 1440,
            height: 875,
        };
        Display {
            bounds: area,
            work_area: area,
            scale,
        }
    }

    /// 오른쪽 아래 구석의 작은 창.
    const CORNER: Rect = Rect {
        x: 1104,
        y: 564,
        width: 320,
        height: 320,
    };

    #[test]
    fn opens_left_of_anchor_aligned_to_bottom() {
        let got = beside_rect(&screen(1.0), CORNER, (560.0, 360.0), 12.0);
        assert_eq!(
            got,
            Rect {
                x: 1104 - 12 - 560,
                y: 564 + 320 - 360,
                width: 560,
                height: 360,
            }
        );
    }

    #[test]
    fn opens_right_when_no_room_on_left() {
        let anchor = Rect { x: 100, ..CORNER };
        let got = beside_rect(&screen(1.0), anchor, (560.0, 360.0), 12.0);
        assert_eq!(got.x, 100 + 320 + 12);
    }

    #[test]
    fn stays_inside_work_area() {
        let anchor = Rect {
            x: 0,
            y: 25,
            width: 1300,
            height: 100,
        };
        let got = beside_rect(&screen(1.0), anchor, (560.0, 360.0), 12.0);
        assert_eq!(got.x, 1440 - 560);
        assert_eq!(got.y, 25);
    }

    #[test]
    fn scales_size_and_gap_by_display_scale() {
        let got = beside_rect(&screen(2.0), CORNER, (100.0, 50.0), 10.0);
        assert_eq!(got.width, 200);
        assert_eq!(got.height, 100);
        assert_eq!(got.x, 1104 - 20 - 200);
    }

    #[test]
    fn shrinks_to_work_area() {
        let got = beside_rect(&screen(1.0), CORNER, (5000.0, 5000.0), 12.0);
        assert_eq!((got.width, got.height), (1440, 875));
        assert_eq!((got.x, got.y), (0, 25));
    }
}

#[cfg(test)]
mod fr_recap_010_tests {
    use super::*;

    fn screen() -> Display {
        let area = Rect {
            x: 0,
            y: 25,
            width: 1440,
            height: 875,
        };
        Display {
            bounds: area,
            work_area: area,
            scale: 1.0,
        }
    }

    #[test]
    fn fr_recap_010_bottom_right_anchor_opens_video_on_left_with_bottoms_aligned() {
        let anchor = Rect {
            x: 1440 - 16 - 320,
            y: 25 + 875 - 16 - 320,
            width: 320,
            height: 320,
        };
        let got = beside_rect(&screen(), anchor, (560.0, 360.0), 12.0);
        assert_eq!(got.x + got.width as i32 + 12, anchor.x);
        assert_eq!(got.y + got.height as i32, anchor.y + anchor.height as i32);
    }

    #[test]
    fn fr_recap_010_left_edge_anchor_opens_video_on_right_inside_work_area() {
        let anchor = Rect {
            x: 0,
            y: 300,
            width: 320,
            height: 320,
        };
        let got = beside_rect(&screen(), anchor, (560.0, 360.0), 12.0);
        assert_eq!(got.x, anchor.x + anchor.width as i32 + 12);
        assert!(got.x + got.width as i32 <= 1440);
        assert!(got.y >= 25 && got.y + got.height as i32 <= 25 + 875);
    }
}

#[cfg(test)]
mod tray_anchor_tests {
    use super::*;

    const PANEL: (f64, f64) = (360.0, 600.0);
    const GAP: f64 = 4.0;

    fn rect(x: i32, y: i32, width: u32, height: u32) -> Rect {
        Rect {
            x,
            y,
            width,
            height,
        }
    }

    /// 메뉴 막대 34pt 아래가 작업 영역인 1710×1112 모니터(논리 좌표라 배율 1)
    fn mac_display() -> Display {
        Display {
            bounds: rect(0, 0, 1710, 1112),
            work_area: rect(0, 34, 1710, 1078),
            scale: 1.0,
        }
    }

    #[test]
    fn anchor_on_retina_display_is_divided_by_its_scale() {
        let displays = [mac_display()];
        // 메뉴 막대의 아이콘. 물리 좌표 (2400, 0) 크기 64×68 = 논리 (1200, 0) 크기 32×34
        let got = anchor_display(&displays, &[2.0], rect(2400, 0, 64, 68));

        assert_eq!(got, Some((0, rect(1200, 0, 32, 34))));
    }

    #[test]
    fn anchor_picks_display_whose_own_scale_puts_it_inside() {
        // 왼쪽은 배율 2인 주 모니터, 오른쪽은 배율 1인 보조 모니터(논리 x 1710부터)
        let displays = [
            mac_display(),
            Display {
                bounds: rect(1710, 0, 2560, 1440),
                work_area: rect(1710, 25, 2560, 1415),
                scale: 1.0,
            },
        ];
        // 보조 모니터 메뉴 막대의 아이콘. 배율 1이라 물리 좌표가 곧 논리 좌표다
        let got = anchor_display(&displays, &[2.0, 1.0], rect(3900, 0, 30, 25));

        assert_eq!(got, Some((1, rect(3900, 0, 30, 25))));
    }

    #[test]
    fn anchor_of_icon_not_yet_laid_out_is_none() {
        // 앱을 켠 직후 메뉴 막대에 놓이기 전의 아이콘은 높이가 0이다. 중심이 모니터 안이어도 위치로 쓰지 않는다
        assert_eq!(
            anchor_display(&[mac_display()], &[2.0], rect(0, 2000, 68, 0)),
            None
        );
        assert_eq!(
            anchor_display(&[mac_display()], &[2.0], rect(2400, 0, 0, 68)),
            None
        );
    }

    #[test]
    fn anchor_outside_every_display_is_none() {
        assert_eq!(
            anchor_display(&[mac_display()], &[2.0], rect(-9000, -9000, 10, 10)),
            None
        );
    }

    #[test]
    fn panel_hangs_below_icon_centered_on_it() {
        let icon = rect(1200, 0, 32, 34);

        // x = 1216 - 180, y = 34 + 4
        assert_eq!(
            below_rect(&mac_display(), icon, PANEL, GAP),
            rect(1036, 38, 360, 600)
        );
    }

    #[test]
    fn panel_near_right_edge_is_pushed_inside_work_area() {
        let icon = rect(1660, 0, 32, 34);

        let got = below_rect(&mac_display(), icon, PANEL, GAP);

        assert_eq!(got, rect(1710 - 360, 38, 360, 600));
    }

    #[test]
    fn panel_scales_size_and_gap_on_physical_desktop() {
        // Windows처럼 물리 좌표에 배율 2인 모니터. 위쪽에 작업 표시줄이 있음
        let d = Display {
            bounds: rect(0, 0, 3840, 2160),
            work_area: rect(0, 96, 3840, 2064),
            scale: 2.0,
        };
        let icon = rect(3000, 0, 64, 96);

        assert_eq!(
            below_rect(&d, icon, PANEL, GAP),
            rect(3032 - 360, 104, 720, 1200)
        );
    }

    #[test]
    fn icon_in_bottom_taskbar_puts_panel_above_it() {
        // Windows 작업 표시줄이 아래에 있어 아이콘 아래로는 자리가 없다
        let d = Display {
            bounds: rect(0, 0, 1920, 1080),
            work_area: rect(0, 0, 1920, 1032),
            scale: 1.0,
        };
        let icon = rect(1700, 1040, 24, 32);

        // 아이콘 위 1040 - 4 - 600 = 436이면 작업 표시줄에 걸리므로 작업 영역 아래 끝 1032 - 600에 맞춘다
        assert_eq!(below_rect(&d, icon, PANEL, GAP), rect(1532, 432, 360, 600));
    }

    #[test]
    fn panel_taller_than_work_area_shrinks_to_it() {
        let d = Display {
            bounds: rect(0, 0, 1280, 500),
            work_area: rect(0, 25, 1280, 475),
            scale: 1.0,
        };
        let icon = rect(1000, 0, 24, 25);

        assert_eq!(below_rect(&d, icon, PANEL, GAP), rect(832, 25, 360, 475));
    }
}

#[cfg(test)]
mod quit_tests {
    use super::*;

    #[test]
    fn fr_window_007_closing_small_window_quits() {
        assert!(quits_when_closed("main"));
    }

    #[test]
    fn fr_window_007_closing_onboarding_does_not_quit() {
        assert!(!quits_when_closed("onboarding"));
    }

    #[test]
    fn fr_window_007_closing_recap_does_not_quit() {
        assert!(!quits_when_closed("recap"));
    }
}

#[cfg(test)]
mod fr_start_014_tests {
    use super::*;
    use proptest::prelude::*;

    const SIZE: (f64, f64) = (360.0, 600.0);
    const GAP: f64 = 4.0;
    const MARGIN: f64 = 8.0;

    fn rect(x: i32, y: i32, width: u32, height: u32) -> Rect {
        Rect {
            x,
            y,
            width,
            height,
        }
    }

    fn display(bounds: Rect, work_area: Rect, scale: f64) -> Display {
        Display {
            bounds,
            work_area,
            scale,
        }
    }

    /// 메뉴 막대 24pt가 위에 있는 1440×900 모니터(논리 좌표라 배율 1)
    fn mac() -> Display {
        display(rect(0, 0, 1440, 900), rect(0, 24, 1440, 876), 1.0)
    }

    #[test]
    fn fr_start_014_opens_centered_below_menu_bar_icon() {
        // 배율 2: 물리 (2000, 0) 48×48 = 논리 (1000, 0) 24×24, 가운데 1012
        let displays = [mac()];
        let (index, icon) = anchor_display(&displays, &[2.0], rect(2000, 0, 48, 48)).unwrap();

        // x = 1012 - 180, y = 24 + 4
        assert_eq!(
            below_rect(&displays[index], icon, SIZE, GAP),
            rect(832, 28, 360, 600)
        );
    }

    #[test]
    fn fr_start_014_icon_near_right_edge_moves_window_left_into_work_area() {
        // 가운데를 맞추면 오른쪽 끝이 1412 + 180 = 1592라 1440을 넘는다
        assert_eq!(
            below_rect(&mac(), rect(1400, 0, 24, 24), SIZE, GAP),
            rect(1080, 28, 360, 600)
        );
    }

    #[test]
    fn fr_start_014_bottom_taskbar_opens_above_icon() {
        // 작업 표시줄 48px이 아래에 있음. 아이콘 위로 띄우면 작업 표시줄에 걸리므로 작업 영역 아래 끝에 맞춘다
        let d = display(rect(0, 0, 1920, 1080), rect(0, 0, 1920, 1032), 1.0);
        let icon = rect(1600, 1044, 24, 24);

        // x = 1612 - 180, y = 1032 - 600
        assert_eq!(below_rect(&d, icon, SIZE, GAP), rect(1432, 432, 360, 600));
    }

    #[test]
    fn fr_start_014_window_above_icon_keeps_gap() {
        // 작업 영역 안의 아이콘이라 위로 띄워도 걸리는 것이 없다
        let d = display(rect(0, 0, 1920, 1080), rect(0, 0, 1920, 1032), 1.0);
        let icon = rect(1600, 950, 24, 24);

        // y = 950 - 4 - 600
        assert_eq!(below_rect(&d, icon, SIZE, GAP), rect(1432, 346, 360, 600));
    }

    #[test]
    fn fr_start_014_secondary_display_in_logical_coordinates() {
        // 배율 2인 주 모니터 오른쪽에 배율 1인 보조 모니터
        let displays = [
            mac(),
            display(rect(1440, 0, 2560, 1440), rect(1440, 24, 2560, 1416), 1.0),
        ];
        let (index, icon) = anchor_display(&displays, &[2.0, 1.0], rect(3400, 0, 24, 24)).unwrap();

        assert_eq!(index, 1);
        // x = 3412 - 180
        assert_eq!(
            below_rect(&displays[index], icon, SIZE, GAP),
            rect(3232, 28, 360, 600)
        );
    }

    #[test]
    fn fr_start_014_secondary_display_uses_its_own_scale() {
        // 물리 좌표. 배율 1인 주 모니터 오른쪽에 배율 1.5인 보조 모니터, 작업 표시줄은 위쪽
        let displays = [
            display(rect(0, 0, 1920, 1080), rect(0, 40, 1920, 1040), 1.0),
            display(rect(1920, 0, 3840, 2160), rect(1920, 60, 3840, 2100), 1.5),
        ];
        let (index, icon) = anchor_display(&displays, &[1.0, 1.0], rect(4000, 0, 36, 60)).unwrap();

        assert_eq!(index, 1);
        // 크기 540×900, 간격 6. x = 4018 - 270, y = 60 + 6
        assert_eq!(
            below_rect(&displays[index], icon, SIZE, GAP),
            rect(3748, 66, 540, 900)
        );
    }

    #[test]
    fn fr_start_014_unknown_icon_opens_top_right_with_margin() {
        // x = 1440 - 8 - 360, y = 24 + 8
        assert_eq!(
            top_corner_rect(&mac(), SIZE, MARGIN),
            rect(1072, 32, 360, 600)
        );
    }

    #[test]
    fn fr_start_014_unknown_icon_margin_follows_scale() {
        let d = display(rect(0, 0, 3840, 2160), rect(0, 0, 3840, 2064), 1.5);

        // 크기 540×900, 여백 12. x = 3840 - 12 - 540
        assert_eq!(top_corner_rect(&d, SIZE, MARGIN), rect(3288, 12, 540, 900));
    }

    fn scale() -> impl Strategy<Value = f64> {
        prop_oneof![Just(1.0), Just(1.25), Just(1.5), Just(2.0), Just(3.0)]
    }

    proptest! {
        #[test]
        fn fr_start_014_never_leaves_work_area(
            (x, y) in (-4000i32..4000, -4000i32..4000),
            (width, height) in (1u32..4000, 1u32..4000),
            scale in scale(),
            (icon_x, icon_y) in (-5000i32..9000, -5000i32..9000),
            (icon_width, icon_height) in (1u32..200, 1u32..200),
        ) {
            let area = rect(x, y, width, height);
            let icon = rect(icon_x, icon_y, icon_width, icon_height);
            let got = below_rect(&display(area, area, scale), icon, SIZE, GAP);

            prop_assert!(got.x >= x && got.y >= y);
            prop_assert!(got.x as i64 + got.width as i64 <= x as i64 + width as i64);
            prop_assert!(got.y as i64 + got.height as i64 <= y as i64 + height as i64);
        }

        #[test]
        fn fr_start_014_centered_with_gap_whenever_it_fits_below(
            // 1440 너비에서 360 창이 좌우로 벗어나지 않는 아이콘 위치
            icon_x in 180i32..1200,
            half_width in 1u32..30,
        ) {
            let icon = rect(icon_x, 0, half_width * 2, 24);
            let got = below_rect(&mac(), icon, SIZE, GAP);

            prop_assert_eq!(got, rect(icon_x + half_width as i32 - 180, 28, 360, 600));
        }
    }
}

#[cfg(test)]
mod startup_tests {
    use super::*;
    use crate::login::domain::model::{LoginFailure, LoginMethod};
    use proptest::prelude::*;

    fn rect(x: i32, y: i32, width: u32, height: u32) -> Rect {
        Rect {
            x,
            y,
            width,
            height,
        }
    }

    fn display(bounds: Rect, work_area: Rect) -> Display {
        Display {
            bounds,
            work_area,
            scale: 1.0,
        }
    }

    /// 보조 모니터(0번)와 주 모니터(1번)
    fn displays() -> [Display; 2] {
        [
            display(rect(1920, 0, 2560, 1440), rect(1920, 0, 2560, 1400)),
            display(rect(0, 0, 1920, 1080), rect(0, 0, 1920, 1040)),
        ]
    }

    #[test]
    fn fr_start_001_no_saved_selection_opens_onboarding() {
        assert_eq!(startup_window(None), "onboarding");
    }

    #[test]
    fn fr_start_001_logged_in_opens_main_whatever_the_method() {
        for method in [
            None,
            Some(LoginMethod::Subscription),
            Some(LoginMethod::ApiKey),
            Some(LoginMethod::Cloud),
            Some(LoginMethod::Other),
        ] {
            assert_eq!(
                startup_window(Some(&LoginStatus::LoggedIn { method })),
                "main",
                "{method:?}"
            );
        }
    }

    #[test]
    fn fr_start_001_logged_out_opens_onboarding() {
        assert_eq!(startup_window(Some(&LoginStatus::LoggedOut)), "onboarding");
    }

    #[test]
    fn fr_start_001_failed_check_opens_onboarding_whatever_the_reason() {
        for reason in [
            LoginFailure::NotInstalled,
            LoginFailure::LaunchFailed,
            LoginFailure::Timeout,
            LoginFailure::UnreadableOutput,
        ] {
            assert_eq!(
                startup_window(Some(&LoginStatus::Failed { reason })),
                "onboarding",
                "{reason:?}"
            );
        }
    }

    #[test]
    fn fr_window_003_direct_launch_opens_in_primary_display_corner() {
        let displays = displays();
        let nowhere = rect(-9000, -9000, 10, 10);

        let index = pick_display(&displays, nowhere, Some(1)).unwrap();

        assert_eq!(index, 1);
        // x = 1920 - 16 - 320, y = 1040 - 16 - 320
        assert_eq!(
            corner_rect(&displays[index], (320.0, 320.0), 16.0),
            rect(1584, 704, 320, 320)
        );
    }

    proptest! {
        #[test]
        fn fr_window_003_window_outside_every_display_picks_primary(
            x in -9000i32..-1000,
            y in -9000i32..9000,
            primary in 0usize..2,
        ) {
            prop_assert_eq!(
                pick_display(&displays(), rect(x, y, 320, 320), Some(primary)),
                Some(primary)
            );
        }
    }
}
