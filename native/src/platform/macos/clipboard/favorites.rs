//! 只枚举收藏元数据。正文按需读取，收藏标识随数据库移动，不依赖各设备的自增行号。
use super::{database, notify, pasteboard};
use rusqlite::{params, Connection, OptionalExtension, Result};
use serde::{Deserialize, Serialize};
use tauri::{Manager, WebviewWindow};

#[derive(Serialize, Deserialize)]
pub struct Favorite {
    uid: String,
    stamp: i64,
    kind: String,
    format: String,
    source: String,
    groups: Vec<String>,
    size: i64,
}

fn list(db: &mut Connection) -> Result<Vec<Favorite>> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS favorite_device(uid TEXT PRIMARY KEY);
        INSERT INTO favorite_device SELECT lower(hex(randomblob(16))) WHERE NOT EXISTS(SELECT 1 FROM favorite_device);
        CREATE TABLE IF NOT EXISTS favorite_ids(
        id INTEGER PRIMARY KEY REFERENCES clips(id) ON DELETE CASCADE, uid TEXT UNIQUE NOT NULL);
        INSERT OR IGNORE INTO favorite_ids SELECT id,lower(hex(randomblob(16))) FROM clips
        WHERE removed=0 AND groups!='[]' AND id NOT IN (SELECT id FROM favorite_ids);",
    )?;
    let mut stmt = db.prepare(
        "SELECT uid,stamp,kind,format,source,groups,size FROM clips JOIN favorite_ids USING(id)
    WHERE removed=0 AND groups!='[]' ORDER BY uid",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Favorite {
            uid: r.get(0)?,
            stamp: r.get(1)?,
            kind: r.get(2)?,
            format: r.get(3)?,
            source: r.get(4)?,
            groups: serde_json::from_str(&r.get::<_, String>(5)?)
                .map_err(|_| rusqlite::Error::InvalidQuery)?,
            size: r.get(6)?,
        })
    })?;
    rows.collect()
}

#[tauri::command]
pub async fn clipboard_favorites(
    window: WebviewWindow,
    uid: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    if window.label() != "main" {
        return Err("window".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = database(window.app_handle(), |db| {
            if let Some(uid) = uid {
                db.query_row(
                    "SELECT CASE WHEN kind='image' THEN image ELSE CAST(text AS BLOB) END
                  FROM favorite_ids JOIN clips USING(id) JOIN bodies USING(id)
                  WHERE uid=?1 AND removed=0 AND groups!='[]'",
                    [uid],
                    |row| row.get::<_, Vec<u8>>(0),
                )
            } else {
                let items = list(db)?;
                let device: String =
                    db.query_row("SELECT uid FROM favorite_device", [], |row| row.get(0))?;
                serde_json::to_vec(&serde_json::json!({"device":device,"items":items}))
                    .map_err(|_| rusqlite::Error::InvalidQuery)
            }
        })?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|_| "favorites")?
}

#[derive(Deserialize)]
struct Change {
    item: Favorite,
    expected: Vec<String>,
}

fn apply(db: &mut Connection, change: Change, body: &[u8], thumb: Option<String>) -> Result<()> {
    let f = change.item;
    let tx = db.transaction()?;
    let current = tx
        .query_row(
            "SELECT id,groups,removed FROM clips JOIN favorite_ids USING(id) WHERE uid=?1",
            [&f.uid],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            },
        )
        .optional()?;
    let groups = serde_json::json!(f.groups).to_string();
    // 在网络请求期间发生的本机更改留给下轮合并，不覆盖正在编辑的分组。
    if let Some((id, old, removed)) = current {
        if removed != 0 || old != serde_json::json!(change.expected).to_string() {
            return Err(rusqlite::Error::InvalidQuery);
        }
        tx.execute(
            "UPDATE clips SET groups=?1 WHERE id=?2",
            params![groups, id],
        )?;
    } else {
        if !change.expected.is_empty()
            || f.groups.is_empty()
            || body.is_empty()
            || f.size != body.len() as i64
        {
            return Err(rusqlite::Error::InvalidQuery);
        }
        let (text, image) = if f.kind == "image" {
            ("", body)
        } else {
            (
                std::str::from_utf8(body).map_err(|_| rusqlite::Error::InvalidQuery)?,
                &[][..],
            )
        };
        let summary = text.chars().take(240).collect::<String>();
        tx.execute(
            "INSERT INTO clips(stamp,day,kind,format,source,summary,size,groups)
          VALUES(?1,date(?1/1000,'unixepoch','localtime'),?2,?3,?4,?5,?6,?7)",
            params![f.stamp, f.kind, f.format, f.source, summary, f.size, groups],
        )?;
        let id = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO bodies(id,text,image,thumb) VALUES(?1,?2,?3,?4)",
            params![id, text, image, thumb],
        )?;
        tx.execute("INSERT INTO favorite_ids VALUES(?1,?2)", params![id, f.uid])?;
    }
    tx.commit()
}

#[tauri::command]
pub async fn apply_favorite(
    window: WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("window".into());
    }
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("body".into());
    };
    let mut parts = bytes.splitn(2, |&b| b == b'\n');
    let header = parts.next().ok_or("header")?;
    let body = parts.next().ok_or("body")?;
    let change: Change = serde_json::from_slice(header).map_err(|_| "header")?;
    let body = body.to_vec();
    tauri::async_runtime::spawn_blocking(move || {
        let thumb = if change.item.kind == "image" && !body.is_empty() {
            Some(pasteboard::thumbnail(&body, 220).ok_or("image")?)
        } else {
            None
        };
        let app = window.app_handle();
        database(app, |db| apply(db, change, &body, thumb))?;
        notify(app, "clipboard-change");
        Ok(())
    })
    .await
    .map_err(|_| "favorites")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn favorites_preserve_local_history_and_reject_stale_edits() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = super::super::store::open(&dir.path().join("test.sqlite")).unwrap();
        assert!(list(&mut db).unwrap().is_empty());
        let change = |groups: Vec<String>, expected: Vec<String>| Change {
            item: Favorite {
                uid: "one".into(),
                kind: "text".into(),
                format: "".into(),
                stamp: 1234567,
                source: "test".into(),
                size: 3,
                groups,
            },
            expected,
        };
        apply(&mut db, change(vec!["dev".into()], vec![]), b"abc", None).unwrap();
        assert_eq!(list(&mut db).unwrap()[0].uid, "one");
        assert!(apply(&mut db, change(vec![], vec![]), &[], None).is_err());
        apply(&mut db, change(vec![], vec!["dev".into()]), &[], None).unwrap();
        assert!(list(&mut db).unwrap().is_empty());
        assert_eq!(super::super::store::read(&db, 1).unwrap().text, "abc");
    }
}
