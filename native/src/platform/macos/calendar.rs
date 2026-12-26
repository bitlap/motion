//! 菜单栏时钟独立于主窗口的 WebView，收起主窗口后仍更新。
use super::menu::STATUS_ITEM_ID;
use objc2::{rc::autoreleasepool, AnyThread, MainThreadMarker};
use objc2_foundation::{
    NSDate, NSDateFormatter, NSLocale, NSPoint, NSRect, NSSize, NSString, NSTimeZone,
};
use serde::{Deserialize, Serialize};
use std::{
    sync::{Condvar, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Rect, WebviewWindow, Wry,
};

pub(super) const ID: &str = "motion-calendar";
const WIDTH: f64 = 300.0;

#[derive(Clone, Default, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct Options {
    show_date: bool,
    show_weekday: bool,
    show_seconds: bool,
    twelve_hour: bool,
    monday_first: bool,
    show_lunar: bool,
    show_weeks: bool,
    show_holidays: Option<bool>,
    show_solar_terms: Option<bool>,
    holiday_region: String,
}

#[derive(Clone, Default, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    enabled: bool,
    locale: String,
    theme: String,
    settings: Options,
}

#[derive(Default)]
pub struct CalendarState {
    config: Mutex<Config>,
    changed: Condvar,
}

impl Config {
    fn title(&self) -> &'static str {
        if self.locale == "zh-CN" {
            "日历"
        } else {
            "Calendar"
        }
    }

    fn clock(&self) -> String {
        autoreleasepool(|_| {
            let now = NSDate::date();
            let formatter = NSDateFormatter::new();
            let locale = NSLocale::initWithLocaleIdentifier(
                NSLocale::alloc(),
                &NSString::from_str(&self.locale),
            );
            formatter.setLocale(Some(&locale));
            formatter.setTimeZone(Some(&NSTimeZone::localTimeZone()));
            let options = &self.settings;
            let date_template = match (options.show_date, options.show_weekday) {
                (true, true) => "MMMdEEE",
                (true, false) => "MMMd",
                (false, true) => "EEE",
                (false, false) => "",
            };
            let date = if date_template.is_empty() {
                String::new()
            } else {
                formatter.setLocalizedDateFormatFromTemplate(&NSString::from_str(date_template));
                format!("{}  ", formatter.stringFromDate(&now))
            };
            let minutes = if options.twelve_hour { "h:mm" } else { "HH:mm" };
            let seconds = if options.show_seconds { ":ss" } else { "" };
            let format = if !options.twelve_hour {
                format!("{minutes}{seconds}")
            } else if self.locale == "zh-CN" {
                format!("a {minutes}{seconds}")
            } else {
                format!("{minutes}{seconds} a")
            };
            formatter.setDateFormat(Some(&NSString::from_str(&format)));
            format!("{date}{}", formatter.stringFromDate(&now))
        })
    }
}

pub fn start_clock(app: AppHandle) {
    std::thread::spawn(move || {
        let state = app.state::<CalendarState>();
        loop {
            let config = state
                .changed
                .wait_while(state.config.lock().unwrap(), |c| !c.enabled)
                .unwrap()
                .clone();
            let interval = if config.settings.show_seconds {
                1000
            } else {
                60_000
            };
            let elapsed = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64;
            let delay = Duration::from_millis(interval - elapsed % interval);
            // 主线程复核配置，防止排队的时钟更新覆盖用户刚保存的设置。
            let update = config.clone();
            let _ = app.run_on_main_thread({
                let app = app.clone();
                move || {
                    if *app.state::<CalendarState>().config.lock().unwrap() == update {
                        if let Some(tray) = app.tray_by_id(STATUS_ITEM_ID) {
                            let _ = tray.set_title(Some(update.clock()));
                        }
                    }
                }
            });
            let current = state.config.lock().unwrap();
            let _ = state
                .changed
                .wait_timeout_while(current, delay, |c| *c == config)
                .unwrap();
        }
    });
}

#[tauri::command]
pub fn set_macos_calendar(window: WebviewWindow, config: Config) -> Result<(), String> {
    if window.label() != "main"
        || !matches!(config.locale.as_str(), "en" | "zh-CN")
        || !matches!(config.theme.as_str(), "system" | "light" | "dark")
    {
        return Err("Invalid calendar configuration".into());
    }
    let app = window.app_handle();
    update_tray(app, &config).map_err(|error| error.to_string())?;
    let state = app.state::<CalendarState>();
    let previous = std::mem::replace(&mut *state.config.lock().unwrap(), config.clone());
    state.changed.notify_one();
    if previous.enabled != config.enabled {
        let handle = app.clone();
        app.run_on_main_thread(move || {
            if config.enabled {
                // 提前加载月历代码，预加载失败时仍可在点击时创建。
                if let Err(error) = super::panel::prepare(&handle, ID, config.title(), WIDTH, 298.)
                {
                    eprintln!("Could not prepare calendar: {error}");
                }
            } else {
                super::panel::close(ID);
                if let Some(host) = handle.get_webview_window(ID) {
                    let _ = host.destroy();
                }
            }
        })
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn update_tray(app: &AppHandle, config: &Config) -> tauri::Result<()> {
    if let Some(tray) = app.tray_by_id(STATUS_ITEM_ID) {
        tray.set_title(config.enabled.then(|| config.clock()))?;
        tray.set_show_menu_on_left_click(!config.enabled)?;
    }
    Ok(())
}

// 使用 AppKit 的实际图标与标题位置分区，事件坐标则由 Tauri 统一转换为物理像素。
fn clock_boundary(tray: &TrayIcon<Wry>) -> Option<f64> {
    tray.with_inner_tray_icon(|icon| {
        let button = icon.ns_status_item()?.button(MainThreadMarker::new()?)?;
        let bounds = button.bounds();
        let cell = button.cell()?;
        let image = cell.imageRectForBounds(bounds);
        let title = cell.titleRectForBounds(bounds);
        let image_end = image.origin.x + image.size.width;
        let boundary = (image_end + title.origin.x.max(image_end)) / 2.0 - bounds.origin.x;
        (boundary > 0.0 && boundary < bounds.size.width).then(|| boundary / bounds.size.width)
    })
    .ok()
    .flatten()
}

fn clock_rect(rect: Rect, click_x: f64, boundary: f64) -> Option<Rect> {
    let origin = rect.position.to_physical::<f64>(1.0);
    let size = rect.size.to_physical::<f64>(1.0);
    let start = origin.x + size.width * boundary;
    (start..origin.x + size.width)
        .contains(&click_x)
        .then(|| Rect {
            position: PhysicalPosition::new(start, origin.y).into(),
            size: PhysicalSize::new(origin.x + size.width - start, size.height).into(),
        })
}

pub(super) fn on_status_click(tray: &TrayIcon<Wry>, event: TrayIconEvent) {
    let TrayIconEvent::Click {
        button: MouseButton::Left,
        button_state: MouseButtonState::Up,
        position,
        rect,
        ..
    } = event
    else {
        return;
    };
    let app = tray.app_handle();
    if !app.state::<CalendarState>().config.lock().unwrap().enabled {
        return;
    }
    let result = if let Some(clock) =
        clock_boundary(tray).and_then(|boundary| clock_rect(rect, position.x, boundary))
    {
        let handle = app.clone();
        app.run_on_main_thread(move || {
            if let Err(error) = toggle_panel(&handle, clock) {
                eprintln!("Could not open calendar: {error}");
            }
        })
    } else {
        tray.show_menu()
    };
    if let Err(error) = result {
        eprintln!("Could not open Motion status item: {error}");
    }
}

fn panel_frame(screen: NSRect, work: NSRect, clock: Rect, scale: f64, height: f64) -> NSRect {
    let origin = clock.position.to_logical::<f64>(scale);
    let size = clock.size.to_logical::<f64>(scale);
    let left = work.origin.x + 5.0;
    let right = work.origin.x + work.size.width - WIDTH - 5.0;
    let x = (origin.x + size.width / 2.0 - WIDTH / 2.0).clamp(left, right.max(left));
    let top =
        (screen.origin.y + screen.size.height - size.height).min(work.origin.y + work.size.height);
    let y = (top - height - 5.0).max(work.origin.y);
    NSRect::new(
        NSPoint::new(x.round(), y.round()),
        NSSize::new(WIDTH, height),
    )
}

fn toggle_panel(app: &AppHandle, clock: Rect) -> tauri::Result<()> {
    let config = app.state::<CalendarState>().config.lock().unwrap().clone();
    if !config.enabled {
        return Ok(());
    }
    let options = &config.settings;
    let height = if options.show_lunar
        || options.show_holidays.unwrap_or(true)
        || options.show_solar_terms.unwrap_or(true)
    {
        298.0
    } else {
        268.0
    };
    super::panel::toggle(app, ID, config.title(), |screen| {
        panel_frame(
            screen.frame(),
            screen.visibleFrame(),
            clock,
            screen.backingScaleFactor(),
            height,
        )
    })
}

// 只允许拉取两个固定来源的公开年度数据。返回前限制大小，前端再校验日期和节名。
#[tauri::command]
pub async fn fetch_macos_holidays(
    window: WebviewWindow,
    region: String,
    year: i32,
) -> Result<serde_json::Value, ()> {
    if !matches!(window.label(), "main" | ID) || !(2022..=2100).contains(&year) {
        return Err(());
    }
    let url = match region.as_str() {
        "CN" => {
            format!("https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/{year}.json")
        }
        "GB" => "https://www.gov.uk/bank-holidays.json".to_owned(),
        _ => return Err(()),
    };
    let mut response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| ())?
        .get(url)
        .send()
        .await
        .map_err(|_| ())?
        .error_for_status()
        .map_err(|_| ())?;
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        if data.len() + chunk.len() > 128 * 1024 {
            return Err(());
        }
        data.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&data).map_err(|_| ())
}

pub(super) fn refresh(host: &WebviewWindow, number: isize) {
    let config = host.state::<CalendarState>().config.lock().unwrap().clone();
    if let Err(err) = host.emit_to(ID, "motion-calendar-open", (number, config)) {
        eprintln!("Could not refresh calendar: {err}");
    }
}

#[tauri::command]
pub fn macos_calendar_ready(window: WebviewWindow, number: Option<isize>) -> Result<(), String> {
    if window.label() != ID {
        return Err("Not the calendar window".into());
    }
    // 点击早于脚本加载时补发打开事件。首帧绘制完成后再显示对应的浮窗。
    window
        .run_on_main_thread(move || match number {
            None => super::panel::refresh_calendar(),
            Some(number) => super::panel::reveal_calendar(number),
        })
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn close_macos_calendar(window: WebviewWindow, open_settings: bool) -> Result<(), String> {
    if window.label() != ID {
        return Err("Not the calendar window".into());
    }
    let app = window.app_handle().clone();
    window
        .run_on_main_thread(|| super::panel::close(ID))
        .map_err(|error| error.to_string())?;
    if open_settings {
        super::menu::reveal_window(&app).map_err(|error| error.to_string())?;
        app.emit_to("main", "motion-open-extensions", ())
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_item_clock_keeps_icon_clicks_for_the_motion_menu() {
        // Retina 屏幕上的状态项位于另一个显示器，事件位置可能为负。
        let status = Rect {
            position: PhysicalPosition::new(-320, 0).into(),
            size: PhysicalSize::new(160, 48).into(),
        };
        assert!(clock_rect(status, -290.0, 0.4).is_none());
        let clock = clock_rect(status, -221.0, 0.4).unwrap();
        assert_eq!(clock.position.to_physical::<i32>(1.0).x, -256);
        assert_eq!(clock.size.to_physical::<u32>(1.0).width, 96);
        assert!(clock_rect(status, -160.0, 0.4).is_none());
    }

    #[test]
    fn clock_above_main_display_ignores_sliding_menu_bar_origin() {
        let screen = NSRect::new(NSPoint::new(-75., 1117.), NSSize::new(1920., 1080.));
        let clock = Rect {
            position: PhysicalPosition::new(1900, -2162).into(),
            size: PhysicalSize::new(320, 66).into(),
        };
        let frame = panel_frame(screen, screen, clock, 2., 298.);
        assert_eq!(frame.origin, NSPoint::new(880., 1861.));
        assert!(super::super::panel::contains(
            screen,
            NSPoint::new(1060., 2197.)
        ));
        assert!(!super::super::panel::contains(
            screen,
            NSPoint::new(1060., 1117.)
        ));
        assert!(super::super::panel::contains(screen, frame.origin));
    }

    #[test]
    fn calendar_respects_visible_bounds_on_left_display_at_both_scales() {
        let screen = NSRect::new(NSPoint::new(-1440., 0.), NSSize::new(1440., 900.));
        let work = NSRect::new(NSPoint::new(-1440., 0.), NSSize::new(1440., 868.));
        for scale in [1., 2.] {
            for (x, expected) in [(-1440., -1435.), (-60., -305.)] {
                let clock = Rect {
                    position: PhysicalPosition::new(x * scale, 0.).into(),
                    size: PhysicalSize::new(60. * scale, 24. * scale).into(),
                };
                let frame = panel_frame(screen, work, clock, scale, 268.);
                assert_eq!(frame.origin, NSPoint::new(expected, 595.));
            }
        }
    }
}
