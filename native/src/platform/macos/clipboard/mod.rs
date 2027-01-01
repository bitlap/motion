//! 只在明确启用后观察 macOS 通用剪贴板。窗口与搜索不持有监听线程的状态锁。
pub mod dispatch;
pub mod favorites;
pub mod pasteboard;
mod store;

use crate::shared::storage::extensions;
use objc2::rc::autoreleasepool;
use objc2_app_kit::NSPasteboard;
use objc2_foundation::{NSPoint, NSRect, NSSize};
use rusqlite::Connection;
use serde::Deserialize;
use std::{
    collections::HashSet,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Condvar, Mutex, OnceLock,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{ipc::Response, AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

pub(super) const ID: &str = "motion-clipboard";

#[derive(Default, Deserialize, serde::Serialize, Clone, PartialEq)]
pub struct Config {
    enabled: bool,
    // 新设置用 null 表示手动清除，区别于旧版本的默认空字符串。
    shortcut: Option<String>,
    days: u16,
    protect: bool,
    #[serde(default)]
    boards: Vec<String>,
    #[serde(default)]
    direct: bool,
    #[serde(default)]
    ocr: bool,
    #[serde(default, rename = "nextShortcut")]
    next_shortcut: String,
}

#[derive(Default)]
struct Watch {
    config: Option<Config>,
    epoch: u64,
    clean: bool,
}

#[derive(Default)]
pub struct Service {
    watch: Mutex<Watch>,
    changed: Condvar,
    db: Mutex<Option<Connection>>,
    shortcut: Mutex<[Option<Shortcut>; 2]>,
    jobs: OnceLock<mpsc::SyncSender<dispatch::Job>>,
    target: Mutex<Option<Arc<dispatch::Target>>>,
}
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
// 迁移与访问数据库都先获取数据库锁，再获取扩展目录锁。关闭连接并刷新 WAL，
// 整个复制期间禁止后台监听或卡片重新打开旧库，下次访问从已提交的目录打开。
pub(crate) fn with_closed_database<T>(
    app: &AppHandle,
    work: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    pause(&app.state::<Service>().db, work)
}

fn pause<T>(
    connection: &Mutex<Option<Connection>>,
    work: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let mut db = connection.lock().map_err(|_| "database")?;
    if let Some(conn) = db.take() {
        if let Err((conn, _)) = conn.close() {
            *db = Some(conn);
            return Err("无法关闭剪贴板数据库，请稍后重试".into());
        }
    }
    work()
}

fn database<T>(
    app: &AppHandle,
    work: impl FnOnce(&mut Connection) -> rusqlite::Result<T>,
) -> Result<T, String> {
    let service = app.state::<Service>();
    let mut db = service.db.lock().map_err(|_| "database")?;
    if db.is_none() {
        let dir = extensions::clipboard_directory(app)?;
        *db = Some(store::open(&dir.join("history.sqlite3")).map_err(|_| "database")?);
    }
    work(db.as_mut().unwrap()).map_err(|_| "database".into())
}
fn notify(app: &AppHandle, event: &str) {
    let _ = app.emit_to("main", event, ());
    let _ = app.emit_to(ID, event, ());
}
pub fn start(app: AppHandle) {
    dispatch::start(app.clone());
    dispatch::ocr_worker(app.clone());
    // 限制队列长度，避免连续复制大图时无限占用内存。串行落库保留复制顺序。
    let (tx, rx) = mpsc::sync_channel(2);
    let writer = app.clone();
    std::thread::spawn(move || {
        for (epoch, stamp, raw) in rx {
            let st = writer.state::<Service>();
            if st.watch.lock().unwrap().epoch != epoch {
                continue;
            }
            let Some(entry) = autoreleasepool(|_| pasteboard::prepare(raw)) else {
                continue;
            };
            let result = database(&writer, |db| {
                if st.watch.lock().unwrap().epoch != epoch {
                    return Ok(false);
                }
                store::insert(db, entry, stamp)?;
                Ok(true)
            });
            match result {
                Ok(true) => notify(&writer, "clipboard-change"),
                Ok(false) => (),
                Err(_) => notify(&writer, "clipboard-error"),
            }
        }
    });
    std::thread::spawn(move || {
        let st = app.state::<Service>();
        let mut last = None;
        let mut known = HashSet::new();
        let mut burst_until = std::time::Instant::now();
        let mut next_clean = 0;
        let mut epoch = 0;
        loop {
            let mut w = st.watch.lock().unwrap();
            while w.config.is_none() {
                w = st.changed.wait(w).unwrap();
            }
            let config = w.config.as_ref().unwrap().clone();
            let clean = std::mem::take(&mut w.clean);
            if epoch != w.epoch {
                last = None;
                epoch = w.epoch;
            }
            drop(w);
            if clean || now() >= next_clean {
                next_clean = now() + 3_600_000;
                if config.enabled
                    || extensions::clipboard_directory(&app)
                        .is_ok_and(|dir| dir.join("history.sqlite3").exists())
                {
                    match database(&app, |db| {
                        store::expire(db, config.days, config.protect, now())
                    }) {
                        Ok(0) => (),
                        Ok(_) => notify(&app, "clipboard-change"),
                        Err(_) => notify(&app, "clipboard-error"),
                    }
                }
            }
            if config.enabled {
                let entry = autoreleasepool(|_| {
                    let board = NSPasteboard::generalPasteboard();
                    let current = board.changeCount();
                    // 启用前已经复制的内容不导入。读完后版本不同则丢弃本次结果。
                    if !last.replace(current).is_some_and(|n| n != current) {
                        return None;
                    }
                    burst_until = std::time::Instant::now() + Duration::from_secs(2);
                    pasteboard::capture(&board, &mut known, current)
                });
                if let Some(entry) = entry {
                    if tx.send((epoch, now(), entry)).is_err() {
                        return;
                    }
                }
            }
            let w = st.watch.lock().unwrap();
            if w.epoch == epoch && !w.clean {
                let delay = if config.enabled {
                    Duration::from_millis(if std::time::Instant::now() < burst_until {
                        12
                    } else {
                        80
                    })
                } else {
                    Duration::from_secs(3600)
                };
                drop(st.changed.wait_timeout(w, delay));
            }
        }
    });
}

fn show(app: &AppHandle) -> tauri::Result<()> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let service = handle.state::<Service>();
        let original = dispatch::target(&service);
        *service.target.lock().unwrap() = original;
        let result = super::panel::toggle(&handle, ID, "Motion", |screen| {
            let work = screen.visibleFrame();
            NSRect::new(
                NSPoint::new(work.origin.x + 12., work.origin.y + 10.),
                NSSize::new(
                    work.size.width - 24.,
                    (work.size.height * 0.43).clamp(295., 378.),
                ),
            )
        });
        if result.is_err() {
            notify(&handle, "clipboard-error")
        }
    })
}

fn allow(window: &WebviewWindow) -> Result<(), String> {
    if matches!(window.label(), "main" | ID) {
        Ok(())
    } else {
        Err("window".into())
    }
}

extern "C" {
    fn motion_clip_system_key(
        code: *const std::ffi::c_char,
        ctrl: bool,
        alt: bool,
        shift: bool,
        cmd: bool,
    ) -> bool;
    fn motion_clip_paste_running() -> bool;
}

#[tauri::command]
pub fn clipboard_paste_running(window: WebviewWindow) -> Result<bool, String> {
    allow(&window)?;
    Ok(unsafe { motion_clip_paste_running() })
}

fn system_key(key: Shortcut) -> bool {
    let code = std::ffi::CString::new(key.key.to_string()).unwrap();
    unsafe {
        motion_clip_system_key(
            code.as_ptr(),
            key.mods.contains(Modifiers::CONTROL),
            key.mods.contains(Modifiers::ALT),
            key.mods.contains(Modifiers::SHIFT),
            key.mods.contains(Modifiers::SUPER),
        )
    }
}

// 同一次按住只触发一次，松开后立即允许下一次按键。
fn first_press(held: &AtomicBool, event: ShortcutState) -> bool {
    let pressed = event == ShortcutState::Pressed;
    !held.swap(pressed, Ordering::Relaxed) && pressed
}

#[tauri::command]
pub fn clipboard_configure(
    window: WebviewWindow,
    config: Config,
    persist: Option<bool>,
) -> Result<(), String> {
    if window.label() != "main" || !matches!(config.days, 0 | 7 | 30 | 90 | 180 | 365) {
        return Err("config".into());
    }
    let app = window.app_handle();
    let service = app.state::<Service>();
    let parse = |raw: &str| -> Result<Option<Shortcut>, String> {
        if !config.enabled || raw.is_empty() {
            return Ok(None);
        }
        let key = raw.parse::<Shortcut>().map_err(|_| "shortcut")?;
        // 禁止占用系统粘贴，避免直接粘贴触发自己的快捷键。
        if key.mods.is_empty() || "Super+KeyV".parse::<Shortcut>().ok() == Some(key) {
            return Err("shortcut".into());
        }
        Ok(Some(key))
    };
    let next = [
        parse(config.shortcut.as_deref().unwrap_or_default())?,
        parse(&config.next_shortcut).map_err(|_| "next-shortcut")?,
    ];
    if next[0].is_some() && next[0] == next[1] {
        return Err("shortcut".into());
    }
    let mut registered = service.shortcut.lock().unwrap();
    let switch = |i: usize, old: Option<Shortcut>, next: Option<Shortcut>| -> Result<(), String> {
        if old == next {
            return Ok(());
        }
        if let Some(key) = next {
            if app.global_shortcut().is_registered(key) || system_key(key) {
                return Err("shortcut".into());
            }
            let held = AtomicBool::new(false);
            app.global_shortcut()
                .on_shortcut(key, move |app, _, event| {
                    if first_press(&held, event.state()) {
                        if i == 0 {
                            let _ = show(app);
                        } else {
                            dispatch::next(app)
                        }
                    }
                })
                .map_err(|_| "shortcut")?;
        }
        if let Some(old) = old {
            if app.global_shortcut().unregister(old).is_err() {
                if let Some(key) = next {
                    let _ = app.global_shortcut().unregister(key);
                }
                return Err("shortcut".into());
            }
        }
        Ok(())
    };
    // 任一注册或设置写入失败时恢复原组合，不提前应用保留规则。
    switch(0, registered[0], next[0])?;
    if switch(1, registered[1], next[1]).is_err() {
        switch(0, next[0], registered[0])?;
        return Err("next-shortcut".into());
    }
    if persist == Some(true) {
        if let Err(e) = extensions::save_clipboard_settings(app, serde_json::json!(config)) {
            switch(1, next[1], registered[1])?;
            switch(0, next[0], registered[0])?;
            return Err(e);
        }
    }
    *registered = next;
    if !config.enabled {
        service.target.lock().unwrap().take();
    }
    let mut watch = service.watch.lock().unwrap();
    if watch.config.as_ref() != Some(&config) {
        if watch.config.as_ref().map(|c| c.enabled) != Some(config.enabled) {
            watch.epoch += 1;
        }
        watch.config = Some(config);
        watch.clean = true;
        service.changed.notify_all();
    }
    Ok(())
}

#[tauri::command]
pub async fn clipboard_history(
    window: WebviewWindow,
    filter: store::Filter,
) -> Result<store::Page, String> {
    allow(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        database(window.app_handle(), |db| store::list(db, &filter))
    })
    .await
    .map_err(|_| "history")?
}

#[tauri::command]
pub async fn clipboard_body(window: WebviewWindow, id: i64) -> Result<Response, String> {
    allow(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let b = database(window.app_handle(), |db| store::read(db, id))?;
        Ok(Response::new(if b.kind == "image" {
            b.image
        } else {
            b.text.into_bytes()
        }))
    })
    .await
    .map_err(|_| "body")?
}

#[tauri::command]
pub async fn clipboard_edit(
    window: WebviewWindow,
    edit: store::Edit,
) -> Result<(i64, usize), String> {
    allow(&window)?;
    if window.label() != "main" && matches!(&edit, store::Edit::Clear { .. }) {
        return Err("window".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        let token = now();
        let delete = matches!(
            &edit,
            store::Edit::Delete { .. }
                | store::Edit::Clear { .. }
                | store::Edit::Batch { group: None, .. }
        );
        let count = database(app, |db| store::edit(db, edit, token))?;
        notify(app, "clipboard-change");
        if delete && count > 0 {
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(13));
                let st = app.state::<Service>();
                st.watch.lock().unwrap().clean = true;
                st.changed.notify_all();
            });
        }
        Ok((token, count))
    })
    .await
    .map_err(|_| "edit")?
}

#[tauri::command]
pub async fn clipboard_copy(
    window: WebviewWindow,
    id: i64,
    text: Option<String>,
) -> Result<(), String> {
    allow(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let body = if let Some(text) = text {
            dispatch::plain_text(text)?
        } else {
            database(window.app_handle(), |db| store::read(db, id))?
        };
        if !autoreleasepool(|_| pasteboard::replay(&NSPasteboard::generalPasteboard(), &body)) {
            return Err("copy".into());
        }
        if window.label() == ID {
            window
                .run_on_main_thread(|| super::panel::close(ID))
                .map_err(|_| "panel")?;
        }
        Ok(())
    })
    .await
    .map_err(|_| "copy")?
}

#[tauri::command]
pub fn clipboard_ready(window: WebviewWindow) -> Result<(), String> {
    if window.label() != ID {
        return Err("window".into());
    }
    window
        .with_webview(|webview| {
            // 只在主线程回调中借用当前 WKWebView，防止旧页面的回调显示新浮窗。
            if let Some(view) = unsafe { webview.inner().cast::<objc2_app_kit::NSView>().as_ref() }
            {
                super::panel::reveal_clipboard(view);
            }
        })
        .map_err(|_| "panel".into())
}

#[tauri::command]
pub fn clipboard_panel(window: WebviewWindow, manage: bool) -> Result<(), String> {
    allow(&window)?;
    let app = window.app_handle();
    if window.label() == "main" {
        return show(app).map_err(|_| "panel".into());
    }
    window
        .run_on_main_thread(|| super::panel::close(ID))
        .map_err(|_| "panel")?;
    if manage {
        super::menu::reveal_window(app).map_err(|_| "panel")?;
        app.emit_to("main", "motion-open-extensions", "clipboard")
            .map_err(|_| "panel")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn card_shortcut_is_distinct_from_paste_and_can_be_cleared() {
        let mut config = Config::default();
        assert!(serde_json::to_value(&config).unwrap()["shortcut"].is_null());
        config.shortcut = Some("Shift+Super+KeyV".into());
        let key = config.shortcut.unwrap().parse::<Shortcut>().unwrap();
        assert_ne!(key, "Super+KeyV".parse::<Shortcut>().unwrap());
    }

    #[test]
    fn rapid_presses_are_distinct_from_auto_repeat() {
        use ShortcutState::{Pressed, Released};
        let held = AtomicBool::new(false);
        let events = [Pressed, Pressed, Released, Pressed, Released, Pressed];
        assert_eq!(
            events.map(|e| first_press(&held, e)),
            [true, false, false, true, false, true]
        );
    }

    #[test]
    fn relocation_flushes_wal_and_excludes_concurrent_writers() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("history.sqlite3");
        let db = store::open(&path).unwrap();
        db.execute_batch("CREATE TABLE fixture(id INTEGER); INSERT INTO fixture VALUES(7)")
            .unwrap();
        let connection = Mutex::new(Some(db));
        let copy = tmp.path().join("copy.sqlite3");
        pause(&connection, || {
            assert!(connection.try_lock().is_err());
            std::fs::copy(&path, &copy).unwrap();
            Ok(())
        })
        .unwrap();
        assert!(connection.lock().unwrap().is_none());
        let loaded = store::open(&copy).unwrap();
        assert_eq!(
            loaded
                .query_row("SELECT id FROM fixture", [], |row| row.get::<_, i32>(0))
                .unwrap(),
            7
        );
    }
}
