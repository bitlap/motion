use objc2_foundation::NSLocale;
use std::{collections::HashSet, process::Command, sync::Mutex};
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
const WORKSPACE_COMMAND: &str = "motion-workspace-command";
const CLOSE: &str = "motion-close";
const CLOSE_WINDOW: &str = "motion-close-window";
const PROJECT: &str = "motion-project";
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
    let enabled = app.state::<WindowState>().0.lock().unwrap().enabled.clone();
    let action = |id: &str, zh, en, shortcut: Option<&str>| {
        MenuItem::with_id(
            app,
            format!("workspace-{id}"),
            text(zh, en),
            enabled.contains(id),
            shortcut,
        )
    };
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
                &[
                    &action("new-page", "新建页面…", "New Page…", Some("Cmd+N"))?,
                    &action("new-tab", "新建标签页", "New Tab", Some("Cmd+T"))?,
                    &action("new-space", "新建项目空间…", "New Workspace…", None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &action(
                        "new-folder",
                        "新建文件夹…",
                        "New Folder…",
                        Some("Cmd+Shift+N"),
                    )?,
                    &action("import-files", "导入文件…", "Import Files…", Some("Cmd+O"))?,
                    &action("import-folder", "导入文件夹…", "Import Folder…", None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &action("save", "保存", "Save", Some("Cmd+S"))?,
                    &action("archive", "导入与导出…", "Import and Export…", None)?,
                    &action("export-pdf", "导出为 PDF…", "Export as PDF…", Some("Cmd+P"))?,
                    &action(
                        "export-markdown",
                        "导出为 Markdown…",
                        "Export as Markdown…",
                        None,
                    )?,
                    &action("export-csv", "导出为 CSV…", "Export as CSV…", None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &action("history", "页面历史…", "Page History…", None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        CLOSE,
                        text("关闭标签页", "Close Tab"),
                        true,
                        Some("Cmd+W"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        CLOSE_WINDOW,
                        text("关闭窗口", "Close Window"),
                        true,
                        Some("Cmd+Shift+W"),
                    )?,
                ],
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
                    &PredefinedMenuItem::separator(app)?,
                    &action("find", "查找…", "Find…", Some("Cmd+F"))?,
                    &action(
                        "search",
                        "搜索整个空间…",
                        "Search Workspace…",
                        Some("Cmd+Shift+F"),
                    )?,
                ],
            )?,
            &Submenu::with_items(
                app,
                text("显示", "View"),
                true,
                &[
                    &action(
                        "sidebar",
                        "切换侧栏",
                        "Toggle Sidebar",
                        Some("Cmd+Backslash"),
                    )?,
                    &action("extensions", "扩展", "Extensions", Some("Cmd+Shift+X"))?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        "zoom-in",
                        text("放大", "Zoom In"),
                        true,
                        Some("Cmd+Equal"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "zoom-out",
                        text("缩小", "Zoom Out"),
                        true,
                        Some("Cmd+Minus"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "zoom-reset",
                        text("实际大小", "Actual Size"),
                        true,
                        Some("Cmd+0"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::fullscreen(
                        app,
                        Some(text("切换全屏", "Toggle Full Screen")),
                    )?,
                ],
            )?,
            &Submenu::with_items(
                app,
                text("前往", "Go"),
                true,
                &[
                    &action("back", "后退", "Back", Some("Cmd+BracketLeft"))?,
                    &action("forward", "前进", "Forward", Some("Cmd+BracketRight"))?,
                    &PredefinedMenuItem::separator(app)?,
                    &action("home", "工作台", "Home", Some("Cmd+Shift+H"))?,
                    &action("files", "文件", "Files", Some("Cmd+Shift+O"))?,
                    &action("trash", "回收站", "Trash", None)?,
                ],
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
                    &action(
                        "prev-tab",
                        "上一个标签页",
                        "Show Previous Tab",
                        Some("Cmd+Shift+BracketLeft"),
                    )?,
                    &action(
                        "next-tab",
                        "下一个标签页",
                        "Show Next Tab",
                        Some("Cmd+Shift+BracketRight"),
                    )?,
                ],
            )?,
            &Submenu::with_id_and_items(
                app,
                HELP_SUBMENU_ID,
                text("帮助", "Help"),
                true,
                &[
                    &action("help", "Motion 使用指南", "Motion Help", None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        PROJECT,
                        text("在 GitHub 上查看 Motion", "Motion on GitHub"),
                        true,
                        None::<&str>,
                    )?,
                    &MenuItem::with_id(app, FEEDBACK, labels.feedback, true, None::<&str>)?,
                ],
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

// 工作区只在可用操作发生变化时通知原生菜单，语言切换重建菜单时沿用当前状态。
#[tauri::command]
pub fn set_macos_menu_state(app: AppHandle, enabled: HashSet<String>) -> tauri::Result<()> {
    let state = app.state::<WindowState>();
    let previous = std::mem::replace(&mut state.0.lock().unwrap().enabled, enabled.clone());
    if let Some(menu) = app.menu() {
        for group in menu.items()?.iter().filter_map(|item| item.as_submenu()) {
            for entry in group.items()? {
                let Some(item) = entry.as_menuitem() else {
                    continue;
                };
                let Some(action) = item.id().as_ref().strip_prefix("workspace-") else {
                    continue;
                };
                if previous.contains(action) != enabled.contains(action) {
                    item.set_enabled(enabled.contains(action))?;
                }
            }
        }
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
        PROJECT => open_web_page("https://github.com/bitlap/motion"),
        CLOSE | CLOSE_WINDOW => {
            let Some(window) = app
                .webview_windows()
                .into_values()
                .find(|w| w.is_focused().unwrap_or(false))
            else {
                return;
            };
            let state = app.state::<WindowState>();
            let has_tabs = state.0.lock().unwrap().enabled.contains("close-tab");
            if window.label() != "main" {
                let _ = window.close();
            } else if event.id().as_ref() == CLOSE && has_tabs {
                let _ = app.emit_to("main", WORKSPACE_COMMAND, "close-tab");
            } else {
                request_close(app, CloseAction::Hide);
            }
        }
        id @ ("zoom-in" | "zoom-out" | "zoom-reset") => {
            if let Some(window) = app.get_webview_window("main") {
                let state = app.state::<WindowState>();
                let step = match id {
                    "zoom-in" => state.0.lock().unwrap().zoom + 1,
                    "zoom-out" => state.0.lock().unwrap().zoom - 1,
                    _ => 0,
                }
                .clamp(-3, 10);
                if window.set_zoom(1.0 + f64::from(step) / 10.0).is_ok() {
                    state.0.lock().unwrap().zoom = step;
                }
            }
        }
        "workspace-find"
            if app
                .get_webview_window("motion-clipboard")
                .is_some_and(|window| window.is_focused().unwrap_or(false)) =>
        {
            let _ = app.emit_to("motion-clipboard", "motion-find-clipboard", ());
        }
        id if id.starts_with("workspace-") => {
            let _ = reveal_window(app);
            let _ = app.emit_to("main", WORKSPACE_COMMAND, &id["workspace-".len()..]);
        }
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
        // 图标和时钟始终共用同一个位置，由 AppKit 保存用户的 ⌘ 拖动结果。
        .autosave_name("org.bitlap.motion.status")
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
    enabled: HashSet<String>,
    zoom: i8,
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
