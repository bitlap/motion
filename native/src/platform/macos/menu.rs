use objc2_foundation::NSLocale;
use std::{process::Command, sync::Mutex};
use tauri::{
    menu::{
        Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID,
    },
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder, Window,
    WindowEvent,
};

const QUIT: &str = "motion-quit";
const ABOUT: &str = "motion-about";
#[cfg(all(feature = "desktop-updater", not(feature = "macos-app-store")))]
const CHECK_UPDATE: &str = "motion-check-update";
const OPEN: &str = "motion-open-window";
const FEEDBACK: &str = "motion-feedback";
const SETTINGS: &str = "motion-settings";
const SAVE_BEFORE_CLOSE: &str = "motion-save-before-close";
const OPEN_SETTINGS: &str = "motion-open-settings";
#[cfg(all(feature = "desktop-updater", not(feature = "macos-app-store")))]
const CHECK_FOR_UPDATES: &str = "motion-check-for-updates";
const ISSUES_PAGE: &str = "https://github.com/bitlap/motion/issues";
pub(super) const STATUS_ITEM_ID: &str = "motion-status";

struct Strings {
    chinese: bool,
    about: &'static str,
    #[cfg(any(
        test,
        all(feature = "desktop-updater", not(feature = "macos-app-store"))
    ))]
    check_update: &'static str,
    open: &'static str,
    feedback: &'static str,
    settings: &'static str,
    quit: &'static str,
}

const ENGLISH: Strings = Strings {
    chinese: false,
    about: "About Motion",
    #[cfg(any(
        test,
        all(feature = "desktop-updater", not(feature = "macos-app-store"))
    ))]
    check_update: "Check for Updates…",
    open: "Open Motion",
    feedback: "Send Feedback",
    settings: "Settings",
    quit: "Quit Motion",
};

const SIMPLIFIED: Strings = Strings {
    chinese: true,
    about: "关于 Motion",
    #[cfg(any(
        test,
        all(feature = "desktop-updater", not(feature = "macos-app-store"))
    ))]
    check_update: "检查更新…",
    open: "打开 Motion",
    feedback: "反馈",
    settings: "设置",
    quit: "退出 Motion",
};

const TRADITIONAL: Strings = Strings {
    chinese: true,
    about: "關於 Motion",
    #[cfg(any(
        test,
        all(feature = "desktop-updater", not(feature = "macos-app-store"))
    ))]
    check_update: "檢查更新…",
    open: "開啟 Motion",
    feedback: "意見回饋",
    settings: "設定",
    quit: "結束 Motion",
};

fn strings_for(locale: &str) -> &'static Strings {
    let locale = locale.to_ascii_lowercase();
    let mut parts = locale.split(['-', '_']);
    if parts.next() != Some("zh") {
        return &ENGLISH;
    }
    if parts.clone().any(|part| part == "hant")
        || (!parts.clone().any(|part| part == "hans")
            && parts.any(|part| matches!(part, "hk" | "mo" | "tw")))
    {
        &TRADITIONAL
    } else {
        &SIMPLIFIED
    }
}

fn system_strings() -> &'static Strings {
    let locale = NSLocale::preferredLanguages()
        .firstObject()
        .map(|language| language.to_string())
        .unwrap_or_default();
    strings_for(&locale)
}

pub fn build(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    build_menu(app, system_strings())
}

fn build_menu(app: &AppHandle, labels: &Strings) -> tauri::Result<Menu<tauri::Wry>> {
    let chinese = labels.chinese;
    let text = |zh, en| if chinese { zh } else { en };
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                "Motion",
                true,
                &[
                    &MenuItem::with_id(app, ABOUT, labels.about, true, None::<&str>)?,
                    #[cfg(all(feature = "desktop-updater", not(feature = "macos-app-store")))]
                    &MenuItem::with_id(app, CHECK_UPDATE, labels.check_update, true, None::<&str>)?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(app, SETTINGS, labels.settings, true, Some("Cmd+,"))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::services(app, Some(text("服务", "Services")))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, Some(text("隐藏 Motion", "Hide Motion")))?,
                    &PredefinedMenuItem::hide_others(
                        app,
                        Some(text("隐藏其他应用", "Hide Others")),
                    )?,
                    &PredefinedMenuItem::show_all(app, Some(text("显示全部", "Show All")))?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(app, QUIT, labels.quit, true, Some("Cmd+Q"))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                text("文件", "File"),
                true,
                &[&PredefinedMenuItem::close_window(
                    app,
                    Some(text("关闭窗口", "Close Window")),
                )?],
            )?,
            &Submenu::with_items(
                app,
                text("编辑", "Edit"),
                true,
                &[
                    &PredefinedMenuItem::undo(app, Some(text("撤销", "Undo")))?,
                    &PredefinedMenuItem::redo(app, Some(text("重做", "Redo")))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, Some(text("剪切", "Cut")))?,
                    &PredefinedMenuItem::copy(app, Some(text("复制", "Copy")))?,
                    &PredefinedMenuItem::paste(app, Some(text("粘贴", "Paste")))?,
                    &PredefinedMenuItem::select_all(app, Some(text("全选", "Select All")))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                text("显示", "View"),
                true,
                &[&PredefinedMenuItem::fullscreen(
                    app,
                    Some(text("切换全屏", "Toggle Full Screen")),
                )?],
            )?,
            &Submenu::with_id_and_items(
                app,
                WINDOW_SUBMENU_ID,
                text("窗口", "Window"),
                true,
                &[
                    &PredefinedMenuItem::minimize(app, Some(text("最小化", "Minimize")))?,
                    &PredefinedMenuItem::maximize(app, Some(text("缩放", "Zoom")))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::close_window(app, Some(text("关闭窗口", "Close Window")))?,
                ],
            )?,
            &Submenu::with_id_and_items(
                app,
                HELP_SUBMENU_ID,
                text("帮助", "Help"),
                true,
                &[&MenuItem::with_id(
                    app,
                    FEEDBACK,
                    labels.feedback,
                    true,
                    None::<&str>,
                )?],
            )?,
        ],
    )
}

// 界面解析系统默认或显式语言后，同步菜单栏、状态栏和独立关于窗口。
#[tauri::command]
pub fn set_macos_language(app: AppHandle, locale: String) -> Result<(), String> {
    if !matches!(locale.as_str(), "en" | "zh-CN") {
        return Err("Unsupported language".into());
    }
    let labels = strings_for(&locale);
    app.set_menu(build_menu(&app, labels).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;
    if let Some(tray) = app.tray_by_id(STATUS_ITEM_ID) {
        tray.set_menu(Some(
            status_menu(&app, labels).map_err(|error| error.to_string())?,
        ))
        .map_err(|error| error.to_string())?;
    }
    if let Some(window) = app.get_webview_window(ABOUT) {
        window
            .set_title(labels.about)
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn handle_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        QUIT => request_close(app, CloseAction::Quit),
        ABOUT => {
            if let Err(error) = show_about(app) {
                eprintln!("Could not open About Motion: {error}");
            }
        }
        #[cfg(all(feature = "desktop-updater", not(feature = "macos-app-store")))]
        CHECK_UPDATE => {
            let _ = reveal_window(app);
            let _ = app.emit_to("main", CHECK_FOR_UPDATES, ());
        }
        OPEN => {
            let _ = reveal_window(app);
        }
        FEEDBACK => open_web_page(ISSUES_PAGE),
        SETTINGS => {
            let _ = reveal_window(app);
            let state = app.state::<WindowState>();
            let mut state = state.0.lock().unwrap();
            if state.ready {
                drop(state);
                let _ = app.emit_to("main", OPEN_SETTINGS, ());
            } else {
                state.open_settings = true;
            }
        }
        _ => {}
    }
}

fn status_menu(app: &AppHandle, labels: &Strings) -> tauri::Result<Menu<tauri::Wry>> {
    Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, OPEN, labels.open, true, None::<&str>)?,
            &MenuItem::with_id(app, ABOUT, labels.about, true, None::<&str>)?,
            #[cfg(all(feature = "desktop-updater", not(feature = "macos-app-store")))]
            &MenuItem::with_id(app, CHECK_UPDATE, labels.check_update, true, None::<&str>)?,
            &MenuItem::with_id(app, FEEDBACK, labels.feedback, true, None::<&str>)?,
            &MenuItem::with_id(app, SETTINGS, labels.settings, true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, QUIT, labels.quit, true, None::<&str>)?,
        ],
    )
}

pub fn build_status_item(app: &AppHandle) -> tauri::Result<()> {
    let menu = status_menu(app, system_strings())?;
    TrayIconBuilder::with_id(STATUS_ITEM_ID)
        .icon_templated(tauri::image::Image::from_bytes(include_bytes!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/icons/status-bar.png"
        )))?)
        .tooltip("Motion")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_tray_icon_event(super::calendar::on_status_click)
        .build(app)?;
    Ok(())
}

fn show_about(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(ABOUT) {
        window.show()?;
        window.set_focus()?;
        return Ok(());
    }
    WebviewWindowBuilder::new(app, ABOUT, WebviewUrl::App("index.html".into()))
        .title(system_strings().about)
        .inner_size(640.0, 720.0)
        .min_inner_size(380.0, 400.0)
        .center()
        .resizable(true)
        .minimizable(false)
        .build()?;
    Ok(())
}

#[derive(PartialEq, Eq, Clone, Copy)]
enum CloseAction {
    Hide,
    Quit,
}

#[derive(Default)]
struct FrontendState {
    ready: bool,
    open_settings: bool,
    close: Option<CloseAction>,
}

impl FrontendState {
    fn queue_close(&mut self, action: CloseAction) -> bool {
        let first_request = self.close.is_none();
        if first_request || action == CloseAction::Quit {
            self.close = Some(action);
        }
        first_request
    }
}

#[derive(Default)]
pub struct WindowState(Mutex<FrontendState>);

pub fn handle_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        if window.label() == "main" {
            api.prevent_close();
            request_close(window.app_handle(), CloseAction::Hide);
        }
    }
}

pub fn handle_run_event(app: &AppHandle, event: RunEvent) {
    match event {
        RunEvent::Reopen { .. } => {
            let _ = reveal_window(app);
        }
        RunEvent::ExitRequested {
            code: None, api, ..
        } => {
            api.prevent_exit();
            request_close(app, CloseAction::Quit);
        }
        _ => {}
    }
}

pub(super) fn reveal_window(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("main") {
        window.show()?;
        window.unminimize()?;
        window.set_focus()?;
    }
    Ok(())
}

fn apply_close(app: &AppHandle, action: CloseAction) -> tauri::Result<()> {
    if action == CloseAction::Quit {
        app.exit(0);
    } else if let Some(window) = app.get_webview_window("main") {
        window.hide()?;
    }
    Ok(())
}

fn request_close(app: &AppHandle, action: CloseAction) {
    let state = app.state::<WindowState>();
    let mut frontend = state.0.lock().unwrap();
    if !frontend.ready {
        drop(frontend);
        let _ = apply_close(app, action);
        return;
    }
    let first_request = frontend.queue_close(action);
    drop(frontend);
    if first_request && app.emit_to("main", SAVE_BEFORE_CLOSE, ()).is_err() {
        state.0.lock().unwrap().close = None;
    }
}

#[tauri::command]
pub fn macos_window_ready(app: AppHandle, state: State<'_, WindowState>) -> bool {
    let mut frontend = state.0.lock().unwrap();
    frontend.ready = true;
    let pending_close = frontend.close.is_some();
    let open_settings = std::mem::take(&mut frontend.open_settings);
    drop(frontend);
    if pending_close {
        let _ = app.emit_to("main", SAVE_BEFORE_CLOSE, ());
    }
    open_settings
}

#[tauri::command]
pub fn complete_macos_close(app: AppHandle, saved: bool) -> Result<(), String> {
    let requested = app.state::<WindowState>().0.lock().unwrap().close.take();
    if let Some(action) = requested {
        if saved {
            apply_close(&app, action)
        } else {
            reveal_window(&app)
        }
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn open_web_page(url: &'static str) {
    tauri::async_runtime::spawn_blocking(move || {
        let _ = Command::new("/usr/bin/open").arg(url).status();
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_quit_takes_priority_during_a_window_close() {
        let mut frontend = FrontendState::default();
        assert!(frontend.queue_close(CloseAction::Hide));
        assert!(!frontend.queue_close(CloseAction::Hide));
        assert!(!frontend.queue_close(CloseAction::Quit));
        assert!(!frontend.queue_close(CloseAction::Hide));
        assert!(matches!(frontend.close.take(), Some(CloseAction::Quit)));
        assert!(frontend.queue_close(CloseAction::Hide));
    }

    #[test]
    fn follows_the_preferred_language_with_an_english_fallback() {
        assert_eq!(strings_for("zh-Hans-CN").about, "关于 Motion");
        assert_eq!(strings_for("zh-Hant").check_update, "檢查更新…");
        assert_eq!(strings_for("zh_TW").about, "關於 Motion");
        assert_eq!(strings_for("zh-Hans-HK").about, "关于 Motion");
        assert_eq!(strings_for("en-US").check_update, "Check for Updates…");
        assert_eq!(strings_for("ja-JP").about, "About Motion");
    }
}
