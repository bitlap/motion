//! 菜单栏时钟独立于主窗口的 WebView，收起主窗口后仍更新。
use super::{menu::STATUS_ITEM_ID, panel};
use objc2::{rc::autoreleasepool, AnyThread, MainThreadMarker};
use objc2_app_kit::{NSEvent, NSEventModifierFlags};
use objc2_foundation::{
    NSDate, NSDateFormatter, NSLocale, NSPoint, NSRect, NSSize, NSString, NSTimeZone,
};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::{
    sync::{Condvar, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Rect, WebviewWindow, Wry,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub(super) const ID: &str = "motion-calendar";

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
    show_time: Option<bool>,
    clock_lunar: bool,
    show_text: bool,
    text: String,
    order: Vec<String>,
    date_format: String,
    hover: bool,
    shortcut: String,
    size: String,
    hide_footer: bool,
    font: i8,
    #[serde(flatten)]
    extra: std::collections::BTreeMap<String, serde_json::Value>,
}

#[derive(Clone, Default, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    enabled: bool,
    locale: String,
    theme: String,
    settings: Options,
    lunar: String,
    space: String,
}

#[derive(Default)]
pub struct CalendarState {
    config: Mutex<Config>,
    changed: Condvar,
    shortcut: Mutex<Option<Shortcut>>,
    click_pending: AtomicBool,
    over: AtomicBool,
    watching: AtomicBool,
    pending: Mutex<Option<String>>,
}

impl Config {
    fn width(&self) -> f64 {
        match self.settings.size.as_str() {
            "compact" => 288.,
            "large" => 360.,
            _ => 320.,
        }
    }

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
            let format_date = |pattern: &str| {
                formatter.setDateFormat(Some(&NSString::from_str(pattern)));
                formatter.stringFromDate(&now).to_string()
            };
            let date = match options.date_format.as_str() {
                "iso" => format_date("yyyy-MM-dd"),
                "numeric" => format_date("MM/dd"),
                _ => {
                    formatter.setLocalizedDateFormatFromTemplate(&NSString::from_str("MMMd"));
                    formatter.stringFromDate(&now).to_string()
                }
            };
            let weekday = format_date("EEE");
            let minutes = if options.twelve_hour { "h:mm" } else { "HH:mm" };
            let seconds = if options.show_seconds { ":ss" } else { "" };
            let format = if !options.twelve_hour {
                format!("{minutes}{seconds}")
            } else if self.locale == "zh-CN" {
                format!("a {minutes}{seconds}")
            } else {
                format!("{minutes}{seconds} a")
            };
            let time = format_date(&format);
            let mut parts = vec![];
            for part in &options.order {
                let value = match part.as_str() {
                    "date" if options.show_date => date.as_str(),
                    "weekday" if options.show_weekday => weekday.as_str(),
                    "time" if options.show_time != Some(false) => time.as_str(),
                    "lunar" if options.clock_lunar => &self.lunar,
                    "text" if options.show_text => options.text.trim(),
                    _ => continue,
                };
                if !value.is_empty() {
                    parts.push(value);
                }
            }
            if parts.is_empty() {
                time
            } else {
                parts.join(" ")
            }
        })
    }
}

fn command_down() -> bool {
    NSEvent::modifierFlags_class().contains(NSEventModifierFlags::Command)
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
            // set_title 会重新布局状态项。⌘ 拖动时只延后时钟线程，松开后按当前时间补刷。
            while command_down() && NSEvent::pressedMouseButtons() & 1 != 0 {
                std::thread::sleep(Duration::from_millis(100));
            }
            let interval =
                if config.settings.show_seconds && config.settings.show_time != Some(false) {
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
    set_shortcut(app, config.enabled, &config.settings.shortcut)?;
    update_tray(app, &config).map_err(|error| error.to_string())?;
    let state = app.state::<CalendarState>();
    let previous = std::mem::replace(&mut *state.config.lock().unwrap(), config.clone());
    state.changed.notify_one();
    if previous != config {
        let handle = app.clone();
        app.run_on_main_thread(move || {
            panel::close(ID);
            if config.enabled {
                // 提前加载月历代码，预加载失败时仍可在点击时创建。
                if let Err(error) =
                    super::panel::prepare(&handle, ID, config.title(), config.width(), 298.)
                {
                    eprintln!("Could not prepare calendar: {error}");
                }
            }
            // 冷启动时通知可能早于主窗口配置。停用扩展也允许一次只读日期预览。
            if handle
                .state::<CalendarState>()
                .pending
                .lock()
                .unwrap()
                .is_some()
            {
                show_calendar(&handle);
            } else if !config.enabled {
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

// AppKit 接管菜单栏排序后，可能只把松开事件交给应用，也可能先松开 ⌘。
fn status_click(pending: &AtomicBool, button: MouseButtonState, command: bool) -> bool {
    if button == MouseButtonState::Down {
        pending.store(!command, Ordering::Release);
        return false;
    }
    pending.swap(false, Ordering::AcqRel) && !command
}

pub(super) fn on_status_click(tray: &TrayIcon<Wry>, event: TrayIconEvent) {
    let app = tray.app_handle();
    let state = app.state::<CalendarState>();
    if let TrayIconEvent::Move { position, rect, .. }
    | TrayIconEvent::Enter { position, rect, .. } = event
    {
        {
            let config = state.config.lock().unwrap();
            if !config.enabled || !config.settings.hover {
                return;
            }
        }
        if command_down() {
            state.over.store(false, Ordering::Release);
            return;
        }
        let clock = clock_boundary(tray).and_then(|b| clock_rect(rect, position.x, b));
        state.over.store(clock.is_some(), Ordering::Release);
        if let Some(clock) = clock {
            watch_hover(app, clock);
        }
        return;
    }
    if matches!(event, TrayIconEvent::Leave { .. }) {
        state.over.store(false, Ordering::Release);
        return;
    }
    let TrayIconEvent::Click {
        button: MouseButton::Left,
        button_state,
        position,
        rect,
        ..
    } = event
    else {
        return;
    };
    if !status_click(&state.click_pending, button_state, command_down())
        || !state.config.lock().unwrap().enabled
    {
        return;
    }
    // AppKit 在拖动或切屏后的首个鼠标事件中可能仍报告旧窗口原点，
    // 且转发的 locationInWindow 可能固定为按钮中心。等布局完成再用原点击位置分区。
    let tray = tray.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        let app = tray.app_handle().clone();
        let _ = app.run_on_main_thread(move || {
            let app = tray.app_handle();
            if !app.state::<CalendarState>().config.lock().unwrap().enabled {
                return;
            }
            let current = tray.rect().ok().flatten();
            let rect = status_rect(rect, current, position.x);
            if let Some(clock) = clock_boundary(&tray).and_then(|b| clock_rect(rect, position.x, b))
            {
                if !panel::pin_hover() {
                    if let Err(error) = toggle_panel(app, clock, false) {
                        eprintln!("Could not open calendar: {error}");
                    }
                }
            } else if let Err(error) = tray.show_menu() {
                eprintln!("Could not open Motion status item: {error}");
            }
        });
    });
}

fn status_rect(event: Rect, current: Option<Rect>, x: f64) -> Rect {
    current
        .filter(|r| {
            let left = r.position.to_physical::<f64>(1.).x;
            let width = r.size.to_physical::<f64>(1.).width;
            (left..left + width).contains(&x)
        })
        .unwrap_or(event)
}

fn panel_frame(
    screen: NSRect,
    work: NSRect,
    clock: Rect,
    scale: f64,
    height: f64,
    width: f64,
) -> NSRect {
    let origin = clock.position.to_logical::<f64>(scale);
    let size = clock.size.to_logical::<f64>(scale);
    let left = work.origin.x + 5.0;
    let right = work.origin.x + work.size.width - width - 5.0;
    let x = (origin.x + size.width / 2.0 - width / 2.0).clamp(left, right.max(left));
    let top =
        (screen.origin.y + screen.size.height - size.height).min(work.origin.y + work.size.height);
    let y = (top - height - 5.0).max(work.origin.y);
    NSRect::new(
        NSPoint::new(x.round(), y.round()),
        NSSize::new(width, height),
    )
}

fn toggle_panel(app: &AppHandle, clock: Rect, hover: bool) -> tauri::Result<()> {
    let config = app.state::<CalendarState>().config.lock().unwrap().clone();
    let from_notification = app
        .state::<CalendarState>()
        .pending
        .lock()
        .unwrap()
        .is_some();
    if !config.enabled && !from_notification {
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
    panel::display_panel(
        app,
        ID,
        config.title(),
        hover,
        from_notification,
        |screen| {
            panel_frame(
                screen.frame(),
                screen.visibleFrame(),
                clock,
                screen.backingScaleFactor(),
                height,
                config.width(),
            )
        },
    )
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
    let date = host
        .state::<CalendarState>()
        .pending
        .lock()
        .unwrap()
        .clone();
    if let Err(err) = host.emit_to(
        ID,
        "motion-calendar-open",
        (number, config, date, panel::hovering()),
    ) {
        eprintln!("Could not refresh calendar: {err}");
    }
}

#[tauri::command]
pub fn macos_calendar_ready(window: WebviewWindow, number: Option<isize>) -> Result<(), String> {
    if window.label() != ID {
        return Err("Not the calendar window".into());
    }
    let handle = window.app_handle().clone();
    // 点击早于脚本加载时补发打开事件。首帧绘制完成后再显示对应的浮窗。
    window
        .run_on_main_thread(move || match number {
            None => super::panel::refresh_calendar(),
            Some(number) => {
                if super::panel::reveal_calendar(number) {
                    handle
                        .state::<CalendarState>()
                        .pending
                        .lock()
                        .unwrap()
                        .take();
                }
            }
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

fn show_calendar(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(STATUS_ITEM_ID) else {
        return;
    };
    if let Ok(Some(rect)) = tray.rect() {
        let _ = toggle_panel(app, rect, false);
    }
}

pub(crate) fn open_date(app: &AppHandle, target: String) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let state = handle.state::<CalendarState>();
        *state.pending.lock().unwrap() = Some(target);
        if !state.config.lock().unwrap().locale.is_empty() {
            panel::close(ID);
            show_calendar(&handle);
        }
    });
}

pub(crate) fn set_shortcut(app: &AppHandle, enabled: bool, value: &str) -> Result<(), String> {
    let next = if enabled && !value.is_empty() {
        let key = value.parse::<Shortcut>().map_err(|_| "shortcut")?;
        if key.mods.is_empty() {
            return Err("shortcut".into());
        }
        Some(key)
    } else {
        None
    };
    let state = app.state::<CalendarState>();
    let mut old = state.shortcut.lock().unwrap();
    if *old == next {
        return Ok(());
    }
    let shortcuts = app.global_shortcut();
    if let Some(key) = next {
        if shortcuts.is_registered(key) {
            return Err("shortcut".into());
        }
        shortcuts
            .on_shortcut(key, |app, _, event| {
                if event.state() == ShortcutState::Pressed {
                    let handle = app.clone();
                    let _ = app.run_on_main_thread(move || show_calendar(&handle));
                }
            })
            .map_err(|_| "shortcut")?;
    }
    if let Some(previous) = *old {
        if shortcuts.unregister(previous).is_err() {
            if let Some(key) = next {
                let _ = shortcuts.unregister(key);
            }
            return Err("shortcut".into());
        }
    }
    *old = next;
    Ok(())
}

// 鼠标进入时才启动短时检查，给用户跨过菜单栏间隙的时间。点击固定后立即退出。
fn watch_hover(app: &AppHandle, clock: Rect) {
    let state = app.state::<CalendarState>();
    if state.watching.swap(true, Ordering::AcqRel) {
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut first = true;
        let mut outside = false;
        loop {
            tokio::time::sleep(Duration::from_millis(if first { 240 } else { 170 })).await;
            let (tx, rx) = tokio::sync::oneshot::channel();
            let app = handle.clone();
            if handle
                .run_on_main_thread(move || {
                    let state = app.state::<CalendarState>();
                    let over = state.over.load(Ordering::Acquire) && !command_down();
                    if first && over && state.config.lock().unwrap().settings.hover {
                        let _ = toggle_panel(&app, clock, true);
                    }
                    let away = !over && !panel::mouse_in_calendar();
                    if panel::hovering() && outside && away {
                        panel::close(ID);
                    }
                    let _ = tx.send((panel::hovering(), away));
                })
                .is_err()
            {
                break;
            }
            let Ok((true, away)) = rx.await else { break };
            outside = away;
            first = false;
        }
        handle
            .state::<CalendarState>()
            .watching
            .store(false, Ordering::Release);
    });
}

#[tauri::command]
pub fn calendar_layout(
    window: WebviewWindow,
    number: isize,
    height: f64,
    pinned: Option<bool>,
) -> Result<(), String> {
    if window.label() != ID || !(180.0..=650.0).contains(&height) {
        return Err("calendar".into());
    }
    window
        .run_on_main_thread(move || panel::layout(number, height, pinned))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn calendar_action(window: WebviewWindow, action: serde_json::Value) -> Result<(), String> {
    if window.label() != ID
        || !window
            .state::<CalendarState>()
            .config
            .lock()
            .unwrap()
            .enabled
    {
        return Err("calendar".into());
    }
    let kind = action["kind"].as_str().ok_or("action")?;
    let app = window.app_handle();
    if matches!(kind, "open" | "note") {
        window
            .run_on_main_thread(|| panel::close(ID))
            .map_err(|e| e.to_string())?;
        super::menu::reveal_window(app).map_err(|e| e.to_string())?;
    }
    app.emit_to("main", "calendar-action", action)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clock_layout_and_sizes_follow_preferences() {
        let mut config: Config = serde_json::from_value(serde_json::json!({
            "locale":"zh-CN","lunar":"正月初一","settings":{
                "order":["text","time","lunar"],"showText":true,"text":"  Motion  ",
                "showTime":false,"clockLunar":true,"size":"compact"
            }
        }))
        .unwrap();
        assert_eq!(config.clock(), "Motion 正月初一");
        assert_eq!(config.width(), 288.);
        config.settings.size = "large".into();
        assert_eq!(config.width(), 360.);
        assert_eq!(Config::default().width(), 320.);
    }

    #[test]
    fn command_drag_never_opens_calendar_or_menu() {
        use MouseButtonState::{Down, Up};
        let pending = AtomicBool::new(false);
        for (down, up) in [(true, true), (true, false), (false, true), (false, false)] {
            assert!(!status_click(&pending, Down, down));
            assert_eq!(status_click(&pending, Up, up), !down && !up);
            assert!(!status_click(&pending, Up, false));
        }
    }

    #[test]
    fn first_click_after_moving_uses_the_settled_status_item() {
        let item = |x| Rect {
            position: PhysicalPosition::new(x, -2160).into(),
            size: PhysicalSize::new(274, 66).into(),
        };
        let updated = status_rect(item(126), Some(item(-14)), 150.);
        assert!(clock_rect(updated, 150., 0.24).is_some());
        assert!(clock_rect(updated, 30., 0.24).is_none());
        let fallback = status_rect(item(-14), Some(item(1200)), 150.);
        assert_eq!(fallback.position.to_physical::<i32>(1.).x, -14);
    }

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
        let frame = panel_frame(screen, screen, clock, 2., 298., 300.);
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
                let frame = panel_frame(screen, work, clock, scale, 268., 300.);
                assert_eq!(frame.origin, NSPoint::new(expected, 595.));
            }
        }
    }
}
