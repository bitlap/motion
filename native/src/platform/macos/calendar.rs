//! 菜单栏时钟独立于主窗口的 WebView，收起主窗口后仍更新。
use super::menu::STATUS_ITEM_ID;
use objc2::{
    define_class, msg_send, rc::autoreleasepool, rc::Retained, runtime::AnyObject, sel, AnyThread,
    MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{
    NSBackingStoreType, NSColor, NSEvent, NSPanel, NSScreen, NSStatusWindowLevel, NSView, NSWindow,
    NSWindowCollectionBehavior as Behavior, NSWindowStyleMask,
};
use objc2_foundation::{
    NSDate, NSDateFormatter, NSLocale, NSObjectNSDelayedPerforming, NSPoint, NSRect, NSSize,
    NSString, NSTimeZone,
};
use serde::{Deserialize, Serialize};
use std::{
    cell::RefCell,
    sync::{Condvar, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Rect, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Wry,
};

const ID: &str = "motion-calendar";
const WIDTH: f64 = 300.0;
const CORNER_RADIUS: f64 = 13.0;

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
    *state.config.lock().unwrap() = config;
    state.changed.notify_one();
    Ok(())
}

fn update_tray(app: &AppHandle, config: &Config) -> tauri::Result<()> {
    if let Some(tray) = app.tray_by_id(STATUS_ITEM_ID) {
        tray.set_title(config.enabled.then(|| config.clock()))?;
        tray.set_show_menu_on_left_click(!config.enabled)?;
    }
    if !config.enabled {
        app.run_on_main_thread(dismiss)?;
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

// Tauri 普通窗口即使 isVisible 为真，也可能仍在其他应用全屏桌面之后。
// 由不激活主应用的 NSPanel 展示内容，隐藏的宿主只负责 WebView 和 IPC 生命周期。
define_class!(
    #[unsafe(super(NSPanel))]
    #[thread_kind = MainThreadOnly]
    #[name = "MotionCalendarPanel"]
    struct CalendarPanel;

    impl CalendarPanel {
        #[unsafe(method(canBecomeKeyWindow))]
        fn accepts_key(&self) -> bool {
            true
        }

        #[unsafe(method(resignKeyWindow))]
        fn resign_key(&self) {
            // 等 AppKit 完成焦点交接再拆除视图。延迟回调只关闭原面板。
            unsafe {
                let _: () = msg_send![super(self), resignKeyWindow];
                self.performSelector_withObject_afterDelay(sel!(dismissIfInactive:), None, 0.0);
            }
        }

        #[unsafe(method(dismissIfInactive:))]
        fn dismiss_if_inactive(&self, _sender: Option<&AnyObject>) {
            let is_current = ACTIVE.with_borrow(|item| {
                item.as_ref().is_some_and(|p| std::ptr::eq(&*p.window, self))
            });
            if is_current && !self.isKeyWindow() {
                dismiss();
            }
        }
    }
);

struct Presentation {
    window: Retained<CalendarPanel>,
    host: WebviewWindow,
    native_host: Retained<NSWindow>,
}

thread_local! {
    static ACTIVE: RefCell<Option<Presentation>> = const { RefCell::new(None) };
}

fn dismiss() {
    let Some(panel) = ACTIVE.take() else {
        return;
    };
    panel.window.orderOut(None);
    // 将内容交还给原窗口再销毁，让 Tauri 按正常顺序释放 WebView。
    let content = panel.window.contentView();
    panel.window.setContentView(None);
    panel.native_host.setContentView(content.as_deref());
    if let Err(error) = panel.host.destroy() {
        eprintln!("Could not close calendar: {error}");
    }
}

fn contains(frame: NSRect, point: NSPoint) -> bool {
    (frame.origin.x..frame.origin.x + frame.size.width).contains(&point.x)
        // AppKit 纵轴朝上，鼠标贴在菜单栏最上边时也属于这个屏幕。
        && point.y > frame.origin.y
        && point.y <= frame.origin.y + frame.size.height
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
    let mtm = MainThreadMarker::new().expect("菜单栏事件必须在主线程处理");
    // 自动隐藏的菜单栏在滑入时可能越过屏幕边缘。用鼠标所在的屏幕取缩放和可用区域。
    let mouse = NSEvent::mouseLocation();
    let Some(screen) = NSScreen::screens(mtm)
        .iter()
        .find(|s| contains(s.frame(), mouse))
    else {
        return Ok(());
    };
    let config = app.state::<CalendarState>().config.lock().unwrap().clone();
    let options = &config.settings;
    let height = if options.show_lunar
        || options.show_holidays.unwrap_or(true)
        || options.show_solar_terms.unwrap_or(true)
    {
        298.0
    } else {
        268.0
    };
    let frame = panel_frame(
        screen.frame(),
        screen.visibleFrame(),
        clock,
        screen.backingScaleFactor(),
        height,
    );
    if let Some(window) = ACTIVE.with_borrow(|a| a.as_ref().map(|p| p.window.clone())) {
        if window.isOnActiveSpace()
            && window.isVisible()
            && contains(screen.frame(), window.frame().origin)
        {
            dismiss();
            return Ok(());
        }
        window.setFrame_display(frame, true);
        window.makeKeyAndOrderFront(None);
        return Ok(());
    }
    let host = WebviewWindowBuilder::new(app, ID, WebviewUrl::App("index.html".into()))
        .title(config.title())
        .inner_size(WIDTH, height)
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .visible(false)
        .focused(false)
        .build()?;
    let owner = host.clone();
    let result = host.with_webview(move |webview| {
        // Tauri 在主线程提供有效的 NSWindow 和 WKWebView。只在回调期间借用视图，
        // 面板持有宿主窗口，关闭时再交还内容。
        let native_host = unsafe { Retained::retain(webview.ns_window().cast::<NSWindow>()) };
        let view = unsafe { webview.inner().cast::<NSView>().as_ref() };
        if let (Some(native_host), Some(view)) = (native_host, view) {
            if let Some(content) = native_host.contentView() {
                let window = create_panel(MainThreadMarker::from(view), frame);
                window.setTitle(&native_host.title());
                native_host.setContentView(None);
                window.setContentView(Some(&content));
                content.setWantsLayer(true);
                if let Some(layer) = content.layer() {
                    window.setOpaque(false);
                    window.setBackgroundColor(Some(&NSColor::clearColor()));
                    layer.setCornerRadius(CORNER_RADIUS);
                    layer.setMasksToBounds(true);
                    window.invalidateShadow();
                }
                ACTIVE.set(Some(Presentation {
                    window: window.clone(),
                    native_host,
                    host: owner,
                }));
                window.makeKeyAndOrderFront(None);
                window.makeFirstResponder(Some(view));
                return;
            }
        }
        eprintln!("Calendar WebView is unavailable");
        let _ = owner.destroy();
    });
    if result.is_err() {
        let _ = host.destroy();
    }
    result
}

fn create_panel(mtm: MainThreadMarker, frame: NSRect) -> Retained<CalendarPanel> {
    // 无边框面板只接收自身的键盘事件，不激活或切换主窗口所在的桌面。
    let window: Retained<CalendarPanel> = unsafe {
        msg_send![
            CalendarPanel::alloc(mtm),
            initWithContentRect: frame,
            styleMask: NSWindowStyleMask::NonactivatingPanel,
            backing: NSBackingStoreType::Buffered,
            defer: false
        ]
    };
    // 所有权由 Retained 管理，关闭时 AppKit 不再额外释放。
    unsafe { window.setReleasedWhenClosed(false) };
    window.setCollectionBehavior(
        Behavior::CanJoinAllSpaces
            | Behavior::FullScreenAuxiliary
            | Behavior::Transient
            | Behavior::IgnoresCycle
            | Behavior::CanJoinAllApplications,
    );
    window.setLevel(NSStatusWindowLevel);
    window.setHidesOnDeactivate(false);
    window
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

#[tauri::command]
pub fn get_macos_calendar(window: WebviewWindow) -> Result<Config, String> {
    if window.label() != ID {
        return Err("Not the calendar window".into());
    }
    Ok(window
        .state::<CalendarState>()
        .config
        .lock()
        .unwrap()
        .clone())
}

#[tauri::command]
pub fn close_macos_calendar(window: WebviewWindow, open_settings: bool) -> Result<(), String> {
    if window.label() != ID {
        return Err("Not the calendar window".into());
    }
    let app = window.app_handle().clone();
    window
        .run_on_main_thread(dismiss)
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
        assert!(contains(screen, NSPoint::new(1060., 2197.)));
        assert!(!contains(screen, NSPoint::new(1060., 1117.)));
        assert!(contains(screen, frame.origin));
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
