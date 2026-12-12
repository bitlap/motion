use crate::platform::desktop::update::RELEASE_PAGE;
use objc2_foundation::NSLocale;
use serde::Serialize;
use std::{process::Command, sync::Mutex};
use tauri::{
    menu::{Menu, MenuEvent, MenuItem, MenuItemKind, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    Window, WindowEvent,
};

const QUIT: &str = "motion-quit";
const ABOUT: &str = "motion-about";
const CHECK_UPDATE: &str = "motion-check-update";
const OPEN: &str = "motion-open-window";
const FEEDBACK: &str = "motion-feedback";
const SETTINGS: &str = "motion-settings";
const SAVE_BEFORE_CLOSE: &str = "motion-save-before-close";
const OPEN_SETTINGS: &str = "motion-open-settings";
const CHECK_FOR_UPDATES: &str = "motion-check-for-updates";
const PROJECT_PAGE: &str = "https://github.com/bitlap/motion";
const ISSUES_PAGE: &str = "https://github.com/bitlap/motion/issues";

struct Strings {
    locale: &'static str,
    about: &'static str,
    description: &'static str,
    check_update: &'static str,
    open: &'static str,
    feedback: &'static str,
    settings: &'static str,
    quit: &'static str,
    show_release: &'static str,
}

const ENGLISH: Strings = Strings {
    locale: "en",
    about: "About Motion",
    description: "Motion is an open-source, local-first knowledge base for documents, notes, and project materials.",
    check_update: "Check for Updates…",
    open: "Open Motion",
    feedback: "Send Feedback",
    settings: "Settings",
    quit: "Quit Motion",
    show_release: "View Release",
};

const SIMPLIFIED: Strings = Strings {
    locale: "zh-Hans",
    about: "关于 Motion",
    description: "Motion 是一款本地优先的开源知识库，用来整理文档、笔记和项目资料。",
    check_update: "检查更新…",
    open: "打开 Motion",
    feedback: "反馈",
    settings: "设置",
    quit: "退出 Motion",
    show_release: "查看发布页",
};

const TRADITIONAL: Strings = Strings {
    locale: "zh-Hant",
    about: "關於 Motion",
    description: "Motion 是一款本機優先的開源知識庫，用來整理文件、筆記和專案資料。",
    check_update: "檢查更新…",
    open: "開啟 Motion",
    feedback: "意見回饋",
    settings: "設定",
    quit: "結束 Motion",
    show_release: "查看發佈頁",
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
    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(application)) = menu.items()?.first() {
        let items = application.items()?;
        let labels = system_strings();
        if let Some(MenuItemKind::Predefined(about)) = items.first() {
            application.remove(about)?;
            let about = MenuItem::with_id(app, ABOUT, labels.about, true, None::<&str>)?;
            application.insert(&about, 0)?;
        }
        let update = MenuItem::with_id(app, CHECK_UPDATE, labels.check_update, true, None::<&str>)?;
        application.insert_items(&[&update, &PredefinedMenuItem::separator(app)?], 2)?;

        // Keep Quit and Cmd+Q on the window's existing save path.
        if let Some(MenuItemKind::Predefined(quit)) = items.last() {
            let guarded = MenuItem::with_id(app, QUIT, quit.text()?, true, Some("Cmd+Q"))?;
            application.remove(quit)?;
            application.append(&guarded)?;
        }
    }
    Ok(menu)
}

pub fn handle_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        QUIT => request_close(app, CloseAction::Quit),
        ABOUT => {
            if let Err(error) = show_about(app) {
                eprintln!("Could not open About Motion: {error}");
            }
        }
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

pub fn build_status_item(app: &AppHandle) -> tauri::Result<()> {
    let labels = system_strings();
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, OPEN, labels.open, true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, ABOUT, labels.about, true, None::<&str>)?,
            &MenuItem::with_id(app, CHECK_UPDATE, labels.check_update, true, None::<&str>)?,
            &MenuItem::with_id(app, FEEDBACK, labels.feedback, true, None::<&str>)?,
            &MenuItem::with_id(app, SETTINGS, labels.settings, true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, QUIT, labels.quit, true, None::<&str>)?,
        ],
    )?;
    TrayIconBuilder::with_id("motion-status")
        .icon_templated(tauri::image::Image::from_bytes(include_bytes!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/icons/status-bar.png"
        )))?)
        .tooltip("Motion")
        .menu(&menu)
        .show_menu_on_left_click(true)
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
        .inner_size(425.0, 292.0)
        .center()
        .resizable(false)
        .minimizable(false)
        .on_navigation(|url| {
            if let Some(page) = [PROJECT_PAGE, ISSUES_PAGE, RELEASE_PAGE]
                .into_iter()
                .find(|page| *page == url.as_str())
            {
                open_web_page(page);
                false
            } else {
                true
            }
        })
        .build()?;
    Ok(())
}

#[derive(Serialize)]
pub struct AboutDetails {
    locale: &'static str,
    version: String,
    description: &'static str,
    links: [AboutLink; 3],
}

#[derive(Serialize)]
struct AboutLink {
    label: &'static str,
    url: &'static str,
}

#[tauri::command]
pub fn about_details(window: WebviewWindow) -> AboutDetails {
    let labels = system_strings();
    AboutDetails {
        locale: labels.locale,
        version: window.app_handle().package_info().version.to_string(),
        description: labels.description,
        links: [
            AboutLink {
                label: "GitHub",
                url: PROJECT_PAGE,
            },
            AboutLink {
                label: labels.feedback,
                url: ISSUES_PAGE,
            },
            AboutLink {
                label: labels.show_release,
                url: RELEASE_PAGE,
            },
        ],
    }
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

fn reveal_window(app: &AppHandle) -> tauri::Result<()> {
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
