//! 临时队列只持有本机记录编号，关闭卡片后仍可逐条取用。退出或停用扩展即清空。
use super::{database, notify, pasteboard, store, Service, ID};
use objc2_app_kit::NSPasteboard;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::ffi::{c_char, c_void, CStr};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewWindow};
use tokio::sync::oneshot;

extern "C" {
    fn motion_clip_access(request: bool) -> bool;
    fn motion_clip_capture() -> *const c_void;
    fn motion_clip_release(target: *const c_void);
    fn motion_clip_paste(target: *const c_void, version: isize, pending: *mut bool) -> bool;
    fn motion_clip_ocr(bytes: *const u8, len: usize) -> *mut c_char;
    fn motion_clip_free(text: *mut c_char);
}

// 原生侧返回持有的不可变快照。跨线程仅用于比较身份，最后一次使用后释放。
pub(super) struct Target(*const c_void);
unsafe impl Send for Target {}
unsafe impl Sync for Target {}
impl Drop for Target {
    fn drop(&mut self) {
        unsafe { motion_clip_release(self.0) }
    }
}

pub(super) fn target(st: &Service) -> Option<Arc<Target>> {
    if !st
        .watch
        .lock()
        .unwrap()
        .config
        .as_ref()
        .is_some_and(|c| c.enabled && c.direct)
    {
        return None;
    }
    let ptr = unsafe { motion_clip_capture() };
    (!ptr.is_null()).then(|| Arc::new(Target(ptr)))
}

#[tauri::command]
pub fn clipboard_access(window: WebviewWindow, request: bool) -> Result<bool, String> {
    super::allow(&window)?;
    if request && window.label() != "main" {
        return Err("window".into());
    }
    Ok(unsafe { motion_clip_access(request) })
}

#[derive(Default)]
struct Queue {
    ids: Vec<i64>,
    done: usize,
}
#[derive(Serialize)]
pub struct Status {
    pending: Vec<(i64, String)>,
    done: usize,
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Action {
    Status,
    Text {
        text: String,
    },
    Queue {
        ids: Vec<i64>,
        #[serde(default)]
        reset: bool,
    },
    Next {
        #[serde(default)]
        copy: bool,
    },
    Send {
        ids: Vec<i64>,
        separator: String,
        plain: bool,
        copy: bool,
    },
}

pub(super) fn plain_text(text: String) -> Result<store::Body, String> {
    if text.trim().is_empty() || text.len() > 8 * 1024 * 1024 {
        return Err("text".into());
    }
    Ok(store::Body {
        kind: "text".into(),
        text,
        ..Default::default()
    })
}

fn compose(
    db: &Connection,
    ids: &[i64],
    separator: &str,
    plain: bool,
) -> rusqlite::Result<store::Body> {
    if ids.is_empty() || ids.len() > 1000 || separator.len() > 256 {
        return Err(rusqlite::Error::InvalidQuery);
    }
    if ids.len() == 1 {
        let mut body = store::read(db, ids[0])?;
        if plain {
            if body.kind == "image" {
                return Err(rusqlite::Error::InvalidQuery);
            }
            body.kind = "text".into();
            body.rich = None;
        }
        return Ok(body);
    }
    let mut text = String::new();
    let mut stmt = db.prepare(
        "SELECT text FROM bodies JOIN clips USING(id) WHERE id=? AND kind!='image' AND removed=0",
    )?;
    for (i, id) in ids.iter().enumerate() {
        let value = stmt.query_row([id], |r| r.get::<_, String>(0))?;
        if i > 0 {
            text.push_str(separator)
        }
        if text.len() + value.len() > 16 * 1024 * 1024 {
            return Err(rusqlite::Error::InvalidQuery);
        }
        text.push_str(&value)
    }
    Ok(store::Body {
        kind: "text".into(),
        text,
        ..Default::default()
    })
}

fn status(db: &Connection, q: &Queue) -> rusqlite::Result<Status> {
    let mut stmt=db.prepare("SELECT coalesce(nullif(title,''),nullif(substr(summary,1,90),''),format) FROM clips WHERE id=? AND removed=0")?;
    let mut pending = Vec::new();
    for &id in &q.ids {
        if let Some(name) = stmt.query_row([id], |r| r.get::<_, String>(0)).optional()? {
            pending.push((id, name))
        }
    }
    Ok(Status {
        pending,
        done: q.done,
    })
}

impl Queue {
    fn head(&mut self, db: &Connection) -> rusqlite::Result<Option<store::Body>> {
        // “下一条”可在卡片已关闭时触发。只跳过已移除的记录，读库失败留在原处。
        while let Some(&id) = self.ids.first() {
            if let Some(body) = store::read(db, id).optional()? {
                return Ok(Some(body));
            }
            self.ids.remove(0);
        }
        Ok(None)
    }

    fn advance(&mut self, delivery: Result<(), String>) -> Result<(), String> {
        delivery?;
        self.ids.remove(0);
        self.done += 1;
        Ok(())
    }
}

pub(super) struct Job {
    action: Action,
    target: Option<Arc<Target>>,
    epoch: u64,
    reply: Option<oneshot::Sender<Result<Status, String>>>,
}

fn mode(st: &Service, epoch: u64) -> Result<bool, String> {
    let w = st.watch.lock().unwrap();
    w.config
        .as_ref()
        .filter(|_| w.epoch == epoch)
        .map(|c| c.enabled && c.direct)
        .ok_or_else(|| "disabled".into())
}

// 卡片收起时 macOS 可能短暂无法查询焦点。只等待明确的过渡状态，
// 一旦目标改变、权限失效或事件已经发出就停止，绝不重发 ⌘V。
fn send_when_ready(
    restoring: bool,
    mut attempt: impl FnMut(&mut bool) -> Result<bool, String>,
) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_millis(700);
    loop {
        let mut pending = false;
        if attempt(&mut pending)? {
            return Ok(());
        }
        if !restoring || !pending || Instant::now() >= deadline {
            return Err("paste".into());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn deliver(app: &AppHandle, job: &Job, body: store::Body, copy: bool) -> Result<(), String> {
    let st = app.state::<Service>();
    let direct = mode(&st, job.epoch)? && !copy;
    let version = objc2::rc::autoreleasepool(|_| {
        let board = NSPasteboard::generalPasteboard();
        pasteboard::replay(&board, &body).then(|| board.changeCount())
    })
    .ok_or("copy")?;
    // 浮层销毁会结束前端调用，不能依赖前端存活来推进队列。只在工作线程等待主线程。
    let restoring = app.get_webview_window(ID).is_some();
    if restoring {
        let (tx, rx) = mpsc::channel();
        app.run_on_main_thread(move || {
            super::super::panel::close(ID);
            let _ = tx.send(());
        })
        .map_err(|_| "panel")?;
        rx.recv_timeout(Duration::from_secs(2))
            .map_err(|_| "panel")?;
        if direct {
            std::thread::sleep(Duration::from_millis(75));
        }
    }
    if direct {
        let target = job.target.as_ref().ok_or("paste")?;
        send_when_ready(restoring, |pending| {
            Ok(mode(&st, job.epoch)? && unsafe { motion_clip_paste(target.0, version, pending) })
        })?;
    }
    Ok(())
}

fn execute(app: &AppHandle, q: &mut Queue, job: &Job) -> Result<Status, String> {
    mode(&app.state::<Service>(), job.epoch)?;
    match &job.action {
        Action::Text { text } => deliver(app, job, plain_text(text.clone())?, false)?,
        Action::Status => {
            let result = database(app, |db| status(db, q))?;
            q.ids = result.pending.iter().map(|v| v.0).collect();
            return Ok(result);
        }
        Action::Queue { ids, reset } => {
            if ids.len() > 1000 {
                return Err("limit".into());
            }
            let new = Queue {
                ids: ids.clone(),
                done: if *reset { 0 } else { q.done },
            };
            let result = database(app, |db| status(db, &new))?;
            if result.pending.len() != new.ids.len() {
                return Err("missing".into());
            }
            *q = new;
            return Ok(result);
        }
        Action::Next { copy } => {
            if let Some(body) = database(app, |db| q.head(db))? {
                q.advance(deliver(app, job, body, *copy))?;
            }
        }
        Action::Send {
            ids,
            separator,
            plain,
            copy,
        } => {
            let body = database(app, |db| compose(db, ids, separator, *plain))?;
            deliver(app, job, body, *copy)?;
        }
    }
    Ok(Status {
        pending: vec![],
        done: q.done,
    })
}

// 单一接收端保证按键顺序。给目标应用留出读取剪贴板的时间，快速连按排队而不丢弃。
pub(super) fn start(app: AppHandle) {
    let (tx, rx) = mpsc::sync_channel::<Job>(1000);
    app.state::<Service>()
        .jobs
        .set(tx)
        .expect("剪贴板派发仅初始化一次");
    std::thread::spawn(move || {
        let mut epoch = 0;
        let mut queue = Queue::default();
        for job in rx {
            if epoch != job.epoch {
                epoch = job.epoch;
                queue = Queue::default();
            }
            let done = queue.done;
            let result = execute(&app, &mut queue, &job);
            if let Err(err) = &result {
                match err.as_str() {
                    "paste" => notify(&app, "clipboard-paste-failed"),
                    "disabled" => (),
                    _ if job.reply.is_none() => notify(&app, "clipboard-error"),
                    _ => (),
                }
            }
            let sent = result.is_ok()
                && (matches!(job.action, Action::Send { .. } | Action::Text { .. })
                    || matches!(job.action, Action::Next { .. }) && queue.done > done);
            if let Some(reply) = job.reply {
                let _ = reply.send(result);
            }
            if sent {
                std::thread::sleep(Duration::from_millis(100));
            }
        }
    });
}

fn submit(
    st: &Service,
    action: Action,
    target: Option<Arc<Target>>,
    reply: Option<oneshot::Sender<Result<Status, String>>>,
) -> Result<(), String> {
    let epoch = st.watch.lock().unwrap().epoch;
    st.jobs
        .get()
        .ok_or("dispatch")?
        .try_send(Job {
            action,
            target,
            epoch,
            reply,
        })
        .map_err(|_| "busy".into())
}

#[tauri::command]
pub async fn clipboard_action(window: WebviewWindow, action: Action) -> Result<Status, String> {
    if window.label() != ID {
        return Err("window".into());
    }
    let st = window.state::<Service>();
    let original = st.target.lock().unwrap().clone();
    let (tx, rx) = oneshot::channel();
    submit(&st, action, original, Some(tx))?;
    rx.await.map_err(|_| "dispatch")?
}

pub fn next(app: &AppHandle) {
    let st = app.state::<Service>();
    let original = if app.get_webview_window(ID).is_some() {
        st.target.lock().unwrap().clone()
    } else {
        target(&st)
    };
    if submit(&st, Action::Next { copy: false }, original, None).is_err() {
        notify(app, "clipboard-error")
    }
}

fn recognize(bytes: &[u8]) -> Result<String, String> {
    static VISION: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _lock = VISION.lock().map_err(|_| "ocr")?;
    unsafe {
        let p = motion_clip_ocr(bytes.as_ptr(), bytes.len());
        if p.is_null() {
            return Err("ocr".into());
        }
        let text = CStr::from_ptr(p)
            .to_string_lossy()
            .chars()
            .take(65536)
            .collect();
        motion_clip_free(p);
        Ok(text)
    }
}

// 手动取字复用已有结果，但不会开启自动索引，也不会把结果写回原图片。
#[tauri::command]
pub async fn clipboard_extract_text(window: WebviewWindow, id: i64) -> Result<String, String> {
    super::allow(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (cached, bytes) = database(window.app_handle(), |db| {
            db.query_row(
                "SELECT NULLIF(ocr,''), CASE WHEN COALESCE(ocr,'')='' THEN image END
             FROM clips JOIN bodies USING(id) WHERE id=? AND kind='image' AND removed=0",
                [id],
                |r| {
                    Ok((
                        r.get::<_, Option<String>>(0)?,
                        r.get::<_, Option<Vec<u8>>>(1)?,
                    ))
                },
            )
        })?;
        if let Some(text) = cached {
            Ok(text)
        } else {
            recognize(&bytes.ok_or("image")?)
        }
    })
    .await
    .map_err(|_| "ocr")?
}

pub fn ocr_worker(app: AppHandle) {
    std::thread::spawn(move || {
        let st = app.state::<Service>();
        let enabled = || {
            st.watch
                .lock()
                .unwrap()
                .config
                .as_ref()
                .is_some_and(|v| v.enabled && v.ocr)
        };
        loop {
            let mut delay = 5_000;
            {
                // 扩展或识别关闭时休眠，重新启用才继续处理历史积压。
                let mut watch = st.watch.lock().unwrap();
                while !watch.config.as_ref().is_some_and(|v| v.enabled && v.ocr) {
                    watch = st.changed.wait(watch).unwrap();
                }
                drop(watch);
                let job = database(&app, |db| {
                    db.query_row(
                        "SELECT id,image FROM clips JOIN bodies USING(id)
                    WHERE kind='image' AND removed=0 AND ocr IS NULL ORDER BY id DESC LIMIT 1",
                        [],
                        |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)),
                    )
                    .optional()
                });
                if let Ok(Some((id, bytes))) = job {
                    // 不在数据库锁内调用 Vision。停用或删除后丢弃迟到的结果。
                    let text = recognize(&bytes).unwrap_or_default();
                    if enabled()
                        && database(&app, |db| {
                            db.execute(
                                "UPDATE clips SET ocr=? WHERE id=? AND removed=0 AND ocr IS NULL",
                                rusqlite::params![text, id],
                            )
                        })
                        .is_ok()
                    {
                        delay = 350;
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(delay));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn focus_recovery_does_not_retry_rejected_or_sent_events() {
        let mut attempts = 0;
        send_when_ready(true, |pending| {
            attempts += 1;
            *pending = attempts == 1;
            Ok(attempts == 2)
        })
        .unwrap();
        assert_eq!(attempts, 2);
        for restoring in [true, false] {
            let mut count = 0;
            let result = send_when_ready(restoring, |pending| {
                count += 1;
                *pending = !restoring;
                Ok(false)
            });
            assert!(result.is_err());
            assert_eq!(count, 1);
        }
    }

    #[test]
    fn ordered_queue_and_plain_paste_do_not_change_history() {
        let dir = tempfile::tempdir().unwrap();
        let db = store::open(&dir.path().join("clips")).unwrap();
        db.execute_batch(
            "INSERT INTO clips(stamp,day,kind,source,format,summary,size)
          VALUES(1,'','text','','','A',1),(2,'','text','','','B',1),(3,'','image','','','',1);
          INSERT INTO bodies SELECT id,summary,NULL,x'' FROM clips;
          INSERT INTO rich_text VALUES(1,'public.html',x'41');",
        )
        .unwrap();
        let mut q = Queue {
            ids: vec![2, 1],
            done: 3,
        };
        assert_eq!(
            status(&db, &q).unwrap().pending,
            vec![(2, "B".to_owned()), (1, "A".to_owned())]
        );
        assert_eq!(compose(&db, &q.ids, " | ", true).unwrap().text, "B | A");
        assert!(compose(&db, &[1, 3], "", false).is_err());
        assert!(compose(&db, &[1], "", true).unwrap().rich.is_none());
        assert!(compose(&db, &[1], "", false).unwrap().rich.is_some());
        db.execute("UPDATE clips SET removed=12 WHERE id=2", [])
            .unwrap();
        assert_eq!(status(&db, &q).unwrap().pending.len(), 1);
        assert!(compose(&db, &q.ids, "", false).is_err());
        q.ids.insert(0, 99);
        assert_eq!(q.head(&db).unwrap().unwrap().text, "A");
        assert!(q.advance(Err("paste".into())).is_err());
        assert_eq!((&q.ids[..], q.done), (&[1i64][..], 3));
        q.advance(Ok(())).unwrap();
        assert!(q.head(&db).unwrap().is_none());
        assert_eq!(q.done, 4);
    }
}
