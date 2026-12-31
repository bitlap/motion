//! 临时队列只持有本机记录编号，关闭卡片后仍可逐条取用。退出或停用扩展即清空。
use super::{database, notify, pasteboard, store, Service, ID};
use objc2_app_kit::NSPasteboard;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::ffi::{c_char, CStr};
use tauri::{AppHandle, Manager, WebviewWindow};

extern "C" {
    fn motion_clip_access(request: bool) -> bool;
    fn motion_clip_target() -> i32;
    fn motion_clip_paste(target: i32, version: isize);
    fn motion_clip_ocr(bytes: *const u8, len: usize) -> *mut c_char;
    fn motion_clip_free(text: *mut c_char);
}

pub fn target() -> i32 {
    unsafe { motion_clip_target() }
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
pub(super) struct Queue {
    ids: Vec<i64>,
    last: Option<std::time::Instant>,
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
    Queue {
        ids: Vec<i64>,
        #[serde(default)]
        reset: bool,
    },
    Next,
    Send {
        ids: Vec<i64>,
        separator: String,
        plain: bool,
        copy: bool,
    },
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

fn execute(app: &AppHandle, action: Action, pid: i32) -> Result<Status, String> {
    let st = app.state::<Service>();
    let mut q = st.queue.try_lock().map_err(|_| "busy")?;
    let (ids, separator, plain, copy, next) = match action {
        Action::Status => {
            let result = database(app, |db| status(db, &q))?;
            q.ids = result.pending.iter().map(|v| v.0).collect();
            return Ok(result);
        }
        Action::Queue { ids, reset } => {
            if ids.len() > 1000 {
                return Err("limit".into());
            }
            let new = Queue {
                last: None,
                ids,
                done: if reset { 0 } else { q.done },
            };
            let result = database(app, |db| status(db, &new))?;
            if result.pending.len() != new.ids.len() {
                return Err("missing".into());
            }
            *q = new;
            return Ok(result);
        }
        Action::Next => {
            let Some(&id) = q.ids.first() else {
                return Ok(Status {
                    pending: vec![],
                    done: 0,
                });
            };
            (vec![id], String::new(), false, false, true)
        }
        Action::Send {
            ids,
            separator,
            plain,
            copy,
        } => (ids, separator, plain, copy, false),
    };
    // 下一条的按键连发不应在前一次系统粘贴完成前改写剪贴板。
    if next
        && q.last
            .is_some_and(|last| last.elapsed() < std::time::Duration::from_millis(180))
    {
        return Ok(Status {
            pending: Vec::new(),
            done: q.done,
        });
    }
    let body = database(app, |db| compose(db, &ids, &separator, plain))?;
    let direct = !copy
        && st
            .watch
            .lock()
            .unwrap()
            .config
            .as_ref()
            .is_some_and(|c| c.enabled && c.direct);
    let version = objc2::rc::autoreleasepool(|_| {
        let board = NSPasteboard::generalPasteboard();
        pasteboard::replay(&board, &body).then(|| board.changeCount())
    })
    .ok_or("copy")?;
    if next {
        q.last = Some(std::time::Instant::now());
        q.ids.remove(0);
        q.done += 1;
    }
    app.run_on_main_thread(move || {
        super::super::panel::close(ID);
        if direct && pid > 0 {
            unsafe { motion_clip_paste(pid, version) }
        }
    })
    .map_err(|_| "panel")?;
    Ok(Status {
        pending: vec![],
        done: q.done,
    })
}

#[tauri::command]
pub async fn clipboard_action(window: WebviewWindow, action: Action) -> Result<Status, String> {
    if window.label() != ID {
        return Err("window".into());
    }
    let app = window.app_handle().clone();
    let pid = *app.state::<Service>().target.lock().unwrap();
    tauri::async_runtime::spawn_blocking(move || execute(&app, action, pid))
        .await
        .map_err(|_| "dispatch")?
}

pub fn next(app: &AppHandle) {
    let pid = target();
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if execute(&app, Action::Next, pid).is_err() {
            notify(&app, "clipboard-error")
        }
    });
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
                    let text = unsafe {
                        let p = motion_clip_ocr(bytes.as_ptr(), bytes.len());
                        if p.is_null() {
                            String::new()
                        } else {
                            let text = CStr::from_ptr(p)
                                .to_string_lossy()
                                .chars()
                                .take(65536)
                                .collect::<String>();
                            motion_clip_free(p);
                            text
                        }
                    };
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
        let q = Queue {
            last: None,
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
    }
}
