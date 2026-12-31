//! 通用本地通知桥接。只允许主窗口主动申请授权，后台重排不会唤起权限弹框。
use serde::{Deserialize, Serialize};
use std::{
    ffi::{c_char, c_void, CStr, CString},
    sync::OnceLock,
};
use tauri::WebviewWindow;
use tokio::sync::{oneshot, Mutex};

type OpenHandler = Box<dyn Fn(&str, String) + Send + Sync>;
static ON_OPEN: OnceLock<OpenHandler> = OnceLock::new();
static QUEUE: Mutex<()> = Mutex::const_new(());

// 冷启动时主窗口可能尚未注册监听器。事件只负责唤醒，主窗口就绪后再取走最后一次点击。
static PENDING_TASK: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

pub(crate) fn open_task(app: &tauri::AppHandle, target: String) {
    if target.is_empty() || target.len() > 512 {
        return;
    }
    if let Ok(mut pending) = PENDING_TASK.lock() {
        *pending = Some(target);
    }
    let _ = super::menu::reveal_window(app);
    let _ = tauri::Emitter::emit_to(app, "main", "motion-task-notification", ());
}

#[tauri::command]
pub(crate) fn take_task_notification(window: WebviewWindow) -> Option<String> {
    if window.label() != "main" {
        return None;
    }
    PENDING_TASK.lock().ok()?.take()
}

extern "C" {
    fn motion_install_notifications(open: extern "C" fn(*const c_char, *const c_char));
    fn motion_schedule_notifications(
        json: *const c_char,
        ctx: *mut c_void,
        done: extern "C" fn(*mut c_void, i32),
    );
}

pub(crate) fn install(handler: impl Fn(&str, String) + Send + Sync + 'static) {
    let _ = ON_OPEN.set(Box::new(handler));
    unsafe { motion_install_notifications(open) }
}

extern "C" fn open(source: *const c_char, target: *const c_char) {
    if source.is_null() || target.is_null() {
        return;
    }
    // 两个字符串由通知中心持有，只在当前回调中借用。
    let source = unsafe { CStr::from_ptr(source) }.to_string_lossy();
    let target = unsafe { CStr::from_ptr(target) }
        .to_string_lossy()
        .into_owned();
    if let Some(handler) = ON_OPEN.get() {
        handler(&source, target);
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Notification {
    id: String,
    title: String,
    body: String,
    target: String,
    sound: bool,
    year: i32,
    month: u8,
    day: u8,
    hour: u8,
    minute: u8,
    #[serde(default)]
    test: bool,
}

impl Notification {
    fn valid(&self) -> bool {
        !self.id.is_empty()
            && self.id.len() <= 128
            && self.title.len() <= 256
            && self.body.len() <= 1024
            && self.target.len() <= 512
            && self.hour < 24
            && self.minute < 60
            && time::Month::try_from(self.month).is_ok_and(|month| {
                time::Date::from_calendar_date(self.year, month, self.day).is_ok()
            })
    }
}
extern "C" fn finish(ctx: *mut c_void, status: i32) {
    // 原生接口的每个分支只回调一次，交还发送端。即使窗口已关闭也释放资源。
    let sender = unsafe { Box::from_raw(ctx.cast::<oneshot::Sender<i32>>()) };
    let _ = sender.send(status);
}

#[tauri::command]
pub(crate) async fn local_notifications(
    window: WebviewWindow,
    source: String,
    items: Vec<Notification>,
    request: bool,
) -> Result<(), String> {
    if window.label() != "main"
        || !matches!(source.as_str(), "calendar" | "preview" | "tasks")
        || items.len() > 60
        || items
            .iter()
            .any(|n| !n.valid() || n.test != (source == "preview"))
    {
        return Err("invalid".into());
    }
    let _guard = QUEUE.lock().await;
    let payload = serde_json::json!({"source":source,"items":items,"request":request});
    let text = CString::new(payload.to_string()).map_err(|_| "invalid")?;
    let (tx, rx) = oneshot::channel::<i32>();
    // 原生端在返回前完成 JSON 解析，不持有 Rust 的字符串指针。
    unsafe {
        motion_schedule_notifications(text.as_ptr(), Box::into_raw(Box::new(tx)).cast(), finish)
    };
    match rx.await {
        Ok(0) => Ok(()),
        Ok(1) => Err("denied".into()),
        Ok(3) => Err("bundle".into()),
        _ => Err("schedule".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_local_components_before_scheduling() {
        let mut n: Notification = serde_json::from_value(serde_json::json!({
            "id":"a","title":"提醒","body":"内容","target":"2028-02-29","sound":false,
            "year":2028,"month":2,"day":29,"hour":20,"minute":0
        }))
        .unwrap();
        assert!(n.valid());
        n.year = 2027;
        assert!(!n.valid());
        n.day = 28;
        n.hour = 24;
        assert!(!n.valid());
        n.hour = 20;
        n.id.clear();
        assert!(!n.valid());
    }
}
