//! 本机历史独立于资料库。列表、统计只读索引与摘要，图片和原文按 ID 单独读取。
use rusqlite::{params, params_from_iter, types::Value, Connection, OptionalExtension, Result};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::Path};

pub const LIMIT: i64 = 48;

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Filter {
    query: String,
    source: String,
    snapshot: Option<i64>,
    kind: String,
    since: Option<i64>,
    until: Option<i64>,
    favorite: bool,
    group: String,
    page: i64,
    day: String,
    max_id: Option<i64>,
    thumbnails: bool,
}

#[derive(Serialize)]
pub struct Item {
    id: i64,
    stamp: i64,
    day: String,
    kind: String,
    source: String,
    format: String,
    summary: String,
    title: String,
    copies: i64,
    groups: Vec<String>,
    size: i64,
    thumb: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    items: Vec<Item>,
    sources: Vec<String>,
    snapshot: Option<i64>,
    days: BTreeMap<String, i64>,
    total: i64,
    today: i64,
    favorites: i64,
    matched: i64,
    protected: i64,
    max_id: i64,
    page: i64,
    limit: i64,
    icons: BTreeMap<String, String>,
}

pub struct Entry {
    pub kind: &'static str,
    pub format: String,
    pub source: String,
    pub text: String,
    pub image: Vec<u8>,
    pub thumb: Option<String>,
    pub icon: Option<String>,
    pub rich: Option<(String, Vec<u8>)>,
}
#[derive(Default)]
pub struct Body {
    pub rich: Option<(String, Vec<u8>)>,
    pub kind: String,
    pub text: String,
    pub image: Vec<u8>,
}

pub fn open(path: &Path) -> Result<Connection> {
    let db = Connection::open(path)?;
    db.busy_timeout(std::time::Duration::from_secs(4))?;
    db.execute_batch("PRAGMA auto_vacuum=INCREMENTAL;
        PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;
        CREATE TABLE IF NOT EXISTS clips(
          id INTEGER PRIMARY KEY AUTOINCREMENT, stamp INTEGER NOT NULL, day TEXT NOT NULL,
          kind TEXT NOT NULL, format TEXT NOT NULL, source TEXT NOT NULL,
          summary TEXT NOT NULL, size INTEGER NOT NULL, groups TEXT NOT NULL DEFAULT '[]',
          removed INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX IF NOT EXISTS by_day ON clips(removed,day,groups);
        CREATE INDEX IF NOT EXISTS recent ON clips(removed,id DESC);
        CREATE INDEX IF NOT EXISTS by_time ON clips(removed,stamp);
        CREATE INDEX IF NOT EXISTS by_kind ON clips(kind,removed,id);
        CREATE TABLE IF NOT EXISTS bodies(id INTEGER PRIMARY KEY REFERENCES clips(id) ON DELETE CASCADE,
          text TEXT NOT NULL,thumb TEXT,image BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS icons(source TEXT PRIMARY KEY, icon TEXT NOT NULL);")?;
    // 旧库只补列和索引，不重写大图。顺序号独立于主键，重复复制后旧清理快照不会命中新记录。
    if !db.column_exists(None, "clips", "seq")? {
        db.execute_batch(
            "BEGIN IMMEDIATE;
          ALTER TABLE clips ADD COLUMN seq INTEGER;
          ALTER TABLE clips ADD COLUMN title TEXT NOT NULL DEFAULT '';
          ALTER TABLE clips ADD COLUMN copies INTEGER NOT NULL DEFAULT 1;
          ALTER TABLE clips ADD COLUMN ocr TEXT;
          COMMIT;",
        )?;
    }
    db.execute_batch("CREATE INDEX IF NOT EXISTS clip_order ON clips(coalesce(seq,id) DESC);
        CREATE INDEX IF NOT EXISTS clip_identical ON clips(kind,size,removed);
        CREATE INDEX IF NOT EXISTS clip_source ON clips(removed,source);
        CREATE INDEX IF NOT EXISTS pending_ocr ON clips(id) WHERE kind='image' AND removed=0 AND ocr IS NULL;
        CREATE TABLE IF NOT EXISTS rich_text(id INTEGER PRIMARY KEY REFERENCES clips(id) ON DELETE CASCADE, flavor TEXT NOT NULL, data BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS favorite_ids(id INTEGER PRIMARY KEY REFERENCES clips(id) ON DELETE CASCADE, uid TEXT UNIQUE NOT NULL);
        CREATE TRIGGER IF NOT EXISTS clip_sequence AFTER INSERT ON clips BEGIN
          UPDATE clips SET seq=(SELECT max(coalesce(seq,id))+1 FROM clips) WHERE id=new.id;
        END;
        CREATE TEMP TABLE tray_order(pos INTEGER PRIMARY KEY,clip INTEGER);
        CREATE TEMP TABLE tray_session(token INTEGER);")?;
    Ok(db)
}

pub fn insert(db: &mut Connection, entry: Entry, stamp: i64) -> Result<()> {
    let tx = db.transaction()?;
    let summary = entry.text.chars().take(240).collect::<String>();
    let size = (entry.text.len() + entry.image.len()) as i64;
    // 先按类型、字节数走索引，再精确比对正文。既有重复项优先复用收藏，不删除独立的历史收藏。
    let existing = tx
        .query_row(
            "SELECT id FROM clips JOIN bodies USING(id)
          WHERE kind=?1 AND size=?2 AND removed=0 AND summary=?3 AND text=?4 AND image=?5
          ORDER BY (groups!='[]') DESC,coalesce(seq,id) DESC LIMIT 1",
            params![entry.kind, size, summary, entry.text, entry.image],
            |r| r.get::<_, i64>(0),
        )
        .optional()?;
    let id = if let Some(id) = existing {
        tx.execute(
            "UPDATE clips SET stamp=?1, day=date(?1/1000,'unixepoch','localtime'),source=?2,
            copies=copies+1,seq=(SELECT max(coalesce(seq,id))+1 FROM clips) WHERE id=?3",
            params![stamp, entry.source, id],
        )?;
        tx.execute("DELETE FROM rich_text WHERE id=?", [id])?;
        id
    } else {
        tx.execute(
            "INSERT INTO clips(stamp,day,kind,format,source,summary,size)
            VALUES(?1,date(?1/1000,'unixepoch','localtime'),?2,?3,?4,?5,?6)",
            params![stamp, entry.kind, entry.format, entry.source, summary, size],
        )?;
        let id = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO bodies(id,text,image,thumb) VALUES(?1,?2,?3,?4)",
            params![id, entry.text, entry.image, entry.thumb],
        )?;
        id
    };
    if let Some((flavor, data)) = entry.rich {
        tx.execute(
            "INSERT INTO rich_text VALUES(?,?,?)",
            params![id, flavor, data],
        )?;
    }
    if let Some(icon) = entry.icon {
        tx.execute(
            "INSERT OR IGNORE INTO icons VALUES(?1,?2)",
            params![entry.source, icon],
        )?;
    }
    tx.commit()
}

pub fn read(db: &Connection, id: i64) -> Result<Body> {
    db.query_row(
        "SELECT kind,text,image,flavor,data FROM clips JOIN bodies USING(id) LEFT JOIN rich_text USING(id) WHERE id=?1 AND removed=0",
        [id],
        |row| {
            Ok(Body {
                kind: row.get(0)?,
                text: row.get(1)?,
                image: row.get(2)?,
                rich: row.get::<_,Option<String>>(3)?.zip(row.get(4)?),
            })
        },
    )
}

// 清理与展示复用筛选条件。提交前限定快照最大顺序号，确认期间新复制的内容不会被清理。
impl Filter {
    fn clause(&self) -> (String, Vec<Value>) {
        let mut sql = "removed=0".to_owned();
        let mut args = vec![];
        for (column, v) in [
            ("stamp>=", self.since),
            ("stamp<", self.until),
            ("coalesce(seq,id)<=", self.max_id),
        ] {
            if let Some(n) = v {
                sql += &format!(" AND {column}?");
                args.push(Value::Integer(n));
            }
        }
        for (column, v) in [
            ("kind", &self.kind),
            ("day", &self.day),
            ("source", &self.source),
        ] {
            if !v.is_empty() {
                sql += &format!(" AND {column}=?");
                args.push(Value::Text(v.clone()));
            }
        }
        if self.favorite {
            sql += " AND groups!='[]'"
        }
        if !self.group.is_empty() {
            sql += " AND EXISTS(SELECT 1 FROM json_each(groups) WHERE value=?)";
            args.push(Value::Text(self.group.clone()));
        }
        for term in self.query.split_whitespace() {
            let word = term.to_lowercase();
            if let Some(app) = word.strip_prefix("app:").filter(|v| !v.is_empty()) {
                sql += " AND instr(lower(source),?)";
                args.push(Value::Text(app.to_owned()));
            } else if let Some(kind) = word.strip_prefix("type:").filter(|v| !v.is_empty()) {
                sql += " AND (kind=? OR lower(format)=?)";
                args.extend([Value::Text(kind.to_owned()), Value::Text(kind.to_owned())]);
            } else {
                sql+=" AND (instr(lower(source||' '||format||' '||title||' '||coalesce(ocr,'')),?) OR id IN (SELECT id FROM bodies WHERE instr(lower(text),?)))";
                args.extend([Value::Text(word.clone()), Value::Text(word)]);
            }
        }
        (sql, args)
    }
}

pub fn list(db: &Connection, f: &Filter) -> Result<Page> {
    if f.query.split_whitespace().count() > 64 {
        return Err(rusqlite::Error::InvalidQuery);
    }
    let (sql, args) = f.clause();
    // 仅底部浮窗维护一份临时顺序快照。远距离滚动按位置索引取摘要，避免重复全文检索及深分页。
    if let Some(token) = f.snapshot {
        let matched: i64 = db.query_row(
            "SELECT (SELECT count(*) FROM tray_order) FROM tray_session WHERE token=?",
            [token],
            |r| r.get(0),
        )?;
        return page(
            db,
            f,
            matched,
            Some(token),
            Vec::new(),
            BTreeMap::new(),
            [0; 5],
        );
    }
    let (total, today, favorites, max_id) = db.query_row(
        "SELECT count(*),
        count(CASE WHEN day=date('now','localtime') THEN 1 END),
        count(CASE WHEN groups!='[]' THEN 1 END),coalesce(max(coalesce(seq,id)),0) FROM clips WHERE removed=0",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    let sources = db
        .prepare("SELECT DISTINCT source FROM clips WHERE removed=0 ORDER BY source LIMIT 500")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<Vec<_>>>()?;
    if f.thumbnails {
        let token: i64 = db.query_row("SELECT abs(random()%9007199254740991)", [], |r| r.get(0))?;
        db.execute_batch("DELETE FROM tray_order; DELETE FROM tray_session;")?;
        let matched=db.execute(&format!("INSERT INTO tray_order(clip) SELECT id FROM clips WHERE {sql} ORDER BY coalesce(seq,id) DESC"),params_from_iter(&args))?;
        db.execute("INSERT INTO tray_session VALUES(?)", [token])?;
        return page(
            db,
            f,
            matched as i64,
            Some(token),
            sources,
            BTreeMap::new(),
            [total, today, favorites, max_id, 0],
        );
    }
    let mut matched = 0i64;
    let mut protected = 0i64;
    let mut days = BTreeMap::new();
    let mut stats = db.prepare(&format!(
        "SELECT day,count(*),sum(groups!='[]') FROM clips WHERE {sql} GROUP BY day"
    ))?;
    let mut rows = stats.query(params_from_iter(&args))?;
    while let Some(row) = rows.next()? {
        let count: i64 = row.get(1)?;
        matched += count;
        protected += row.get::<_, i64>(2)?;
        days.insert(row.get(0)?, count);
    }
    page(
        db,
        f,
        matched,
        None,
        sources,
        days,
        [total, today, favorites, max_id, protected],
    )
}

fn page(
    db: &Connection,
    f: &Filter,
    matched: i64,
    snapshot: Option<i64>,
    sources: Vec<String>,
    days: BTreeMap<String, i64>,
    [total, today, favorites, max_id, protected]: [i64; 5],
) -> Result<Page> {
    let page = f.page.clamp(0, (matched - 1).max(0) / LIMIT);
    let offset = page * LIMIT;
    let mut icons = BTreeMap::new();
    let thumb = if f.thumbnails {
        "(SELECT thumb FROM bodies WHERE bodies.id=clips.id)"
    } else {
        "NULL"
    };
    let (from, args) = if snapshot.is_some() {
        (format!("tray_order JOIN clips ON clip=id WHERE pos>{offset} AND pos<={} AND removed=0 ORDER BY pos",offset+LIMIT),vec![])
    } else {
        let (sql, args) = f.clause();
        (
            format!(
                "clips WHERE {sql} ORDER BY coalesce(seq,id) DESC LIMIT {LIMIT} OFFSET {offset}"
            ),
            args,
        )
    };
    let mut stmt = db.prepare(&format!(
        "SELECT id,stamp,day,kind,source,format,summary,groups,size,{thumb},title,copies FROM {from}"
    ))?;
    let items = stmt
        .query_map(params_from_iter(&args), |r| {
            let source: String = r.get(4)?;
            if !icons.contains_key(&source) {
                if let Ok(icon) =
                    db.query_row("SELECT icon FROM icons WHERE source=?", [&source], |row| {
                        row.get::<_, String>(0)
                    })
                {
                    icons.insert(source.clone(), icon);
                }
            }
            Ok(Item {
                id: r.get(0)?,
                stamp: r.get(1)?,
                day: r.get(2)?,
                kind: r.get(3)?,
                source,
                format: r.get(5)?,
                summary: r.get(6)?,
                groups: serde_json::from_str(&r.get::<_, String>(7)?).unwrap_or_default(),
                size: r.get(8)?,
                thumb: r.get(9)?,
                title: r.get(10)?,
                copies: r.get(11)?,
            })
        })?
        .collect::<Result<Vec<_>>>()?;
    Ok(Page {
        sources,
        snapshot,
        items,
        days,
        total,
        today,
        favorites,
        matched,
        protected,
        max_id,
        page,
        limit: LIMIT,
        icons,
    })
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Edit {
    Batch {
        ids: Vec<i64>,
        group: Option<String>,
        #[serde(default)]
        remove: bool,
    },
    Rename {
        id: i64,
        title: String,
    },
    Text {
        id: i64,
        text: String,
    },
    Star {
        id: i64,
        groups: Vec<String>,
    },
    Delete {
        id: i64,
    },
    Clear {
        filter: Filter,
        protect: bool,
    },
    Undo {
        token: i64,
    },
}

pub fn edit(db: &Connection, edit: Edit, token: i64) -> Result<usize> {
    match edit {
        Edit::Batch { ids, group, remove } => {
            if ids.is_empty() || ids.len() > 1000 {
                return Err(rusqlite::Error::InvalidQuery);
            }
            let tx = db.unchecked_transaction()?;
            for id in &ids {
                let changed = if let Some(g) = &group {
                    let old: String = tx.query_row(
                        "SELECT groups FROM clips WHERE id=? AND removed=0",
                        [id],
                        |r| r.get(0),
                    )?;
                    let mut groups: Vec<String> =
                        serde_json::from_str(&old).map_err(|_| rusqlite::Error::InvalidQuery)?;
                    if g.is_empty() {
                        groups.clear()
                    } else if remove {
                        groups.retain(|v| v != g)
                    } else if !groups.contains(g) {
                        groups.push(g.clone())
                    }
                    tx.execute(
                        "UPDATE clips SET groups=? WHERE id=?",
                        params![serde_json::json!(groups).to_string(), id],
                    )?
                } else {
                    tx.execute(
                        "UPDATE clips SET removed=? WHERE id=? AND removed=0",
                        [token, *id],
                    )?
                };
                if changed != 1 {
                    return Err(rusqlite::Error::QueryReturnedNoRows);
                }
            }
            tx.commit()?;
            Ok(ids.len())
        }
        Edit::Rename { id, title } if title.chars().count() <= 120 => db.execute(
            "UPDATE clips SET title=? WHERE id=? AND removed=0",
            params![title.trim(), id],
        ),
        Edit::Text { id, text } if !text.trim().is_empty() && text.len() <= 2 * 1024 * 1024 => {
            let tx = db.unchecked_transaction()?;
            // 未修改就保存时保留富文本和已同步的收藏身份。
            let same:bool=tx.query_row(
                "SELECT text=? FROM bodies JOIN clips USING(id) WHERE id=? AND removed=0 AND kind NOT IN ('file','image')",
                params![text,id],|r|r.get(0))?;
            if same {
                return Ok(0);
            }
            let (kind, format) = super::pasteboard::classify(&text);
            let summary = text.chars().take(240).collect::<String>();
            tx.execute(
                "UPDATE clips SET kind=?,format=?,summary=?,size=? WHERE id=?",
                params![kind, format, summary, text.len() as i64, id],
            )?;
            tx.execute("UPDATE bodies SET text=? WHERE id=?", params![text, id])?;
            tx.execute("DELETE FROM rich_text WHERE id=?", [id])?;
            // 云端收藏正文不可变。编辑后以新标识发布，旧标识沿用原协议移出收藏。
            tx.execute("DELETE FROM favorite_ids WHERE id=?", [id])?;
            tx.commit()?;
            Ok(1)
        }
        Edit::Rename { .. } | Edit::Text { .. } => Err(rusqlite::Error::InvalidQuery),
        Edit::Star { id, groups } => db.execute(
            "UPDATE clips SET groups=? WHERE id=? AND removed=0",
            params![serde_json::to_string(&groups).unwrap(), id],
        ),
        Edit::Delete { id } => db.execute(
            "UPDATE clips SET removed=? WHERE id=? AND removed=0",
            [token, id],
        ),
        Edit::Clear { filter, protect } => {
            if filter.max_id.is_none() {
                return Err(rusqlite::Error::InvalidQuery);
            }
            let (mut sql, mut args) = filter.clause();
            if protect {
                sql += " AND groups='[]'"
            }
            args.insert(0, Value::Integer(token));
            db.execute(
                &format!("UPDATE clips SET removed=? WHERE {sql}"),
                params_from_iter(args),
            )
        }
        Edit::Undo { token } => db.execute(
            "UPDATE clips SET removed=0 WHERE removed=? AND removed>0",
            [token],
        ),
    }
}

pub fn expire(db: &Connection, days: u16, protect: bool, now: i64) -> Result<usize> {
    let removed = db.execute(
        "DELETE FROM clips WHERE removed>0 AND removed<=?",
        [now - 12_000],
    )?;
    let expired = if days > 0 {
        let cutoff = if days == 365 {
            "-1 year".to_owned()
        } else {
            format!("-{days} days")
        };
        db.execute("DELETE FROM clips WHERE removed=0 AND stamp < CAST(strftime('%s',?1/1000,'unixepoch',?2) AS INTEGER)*1000 AND (?3=0 OR groups='[]')",params![now,cutoff,protect])?
    } else {
        0
    };
    if removed + expired > 0 {
        db.execute_batch("DELETE FROM icons WHERE source NOT IN(SELECT source FROM clips); PRAGMA incremental_vacuum(256);")?;
    }
    Ok(expired)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn add(db: &mut Connection, t: i64) {
        insert(
            db,
            Entry {
                kind: "text",
                format: "Text".into(),
                source: "Notes".into(),
                text: format!("一段文本 {t}"),
                rich: None,
                image: vec![],
                thumb: None,
                icon: None,
            },
            t,
        )
        .unwrap()
    }
    #[test]
    fn expiry_and_cleanup_are_scoped() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("clips");
        let mut db = open(&path).unwrap();
        let now = 1_790_000_000_000;
        let day = 86_400_000;
        for age in [390, 300, 200, 10] {
            add(&mut db, now - age * day)
        }
        edit(
            &db,
            Edit::Star {
                id: 1,
                groups: vec!["a".into(), "b".into()],
            },
            1,
        )
        .unwrap();
        assert_eq!(expire(&db, 365, true, now).unwrap(), 0);
        assert_eq!(expire(&db, 180, true, now).unwrap(), 2);
        let f = Filter::default();
        let p = list(&db, &f).unwrap();
        assert_eq!((p.total, p.favorites), (2, 1));
        add(&mut db, now);
        let filter = Filter {
            max_id: Some(p.max_id),
            ..Default::default()
        };
        assert_eq!(
            edit(
                &db,
                Edit::Clear {
                    filter,
                    protect: true
                },
                now
            )
            .unwrap(),
            1
        );
        drop(db);
        let db = open(&path).unwrap();
        assert_eq!(list(&db, &f).unwrap().total, 2);
        assert_eq!(edit(&db, Edit::Undo { token: now }, 0).unwrap(), 1);
        assert_eq!(expire(&db, 365, false, now).unwrap(), 1);
        assert_eq!(list(&db, &f).unwrap().total, 2);
    }
    #[test]
    fn legacy_recopy_keeps_favorite_and_respects_clear_snapshot() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("old.sqlite");
        Connection::open(&path)
            .unwrap()
            .execute_batch(
                "CREATE TABLE clips(
            id INTEGER PRIMARY KEY AUTOINCREMENT, stamp INTEGER NOT NULL, day TEXT NOT NULL,
            kind TEXT NOT NULL, format TEXT NOT NULL, source TEXT NOT NULL,
            summary TEXT NOT NULL, size INTEGER NOT NULL, groups TEXT NOT NULL DEFAULT '[]',
            removed INTEGER NOT NULL DEFAULT 0);
            INSERT INTO clips VALUES(1,1,'','text','Text','Notes','一段文本 1',14,'[\"dev\"]',0);
            CREATE TABLE bodies(id INTEGER PRIMARY KEY REFERENCES clips(id) ON DELETE CASCADE,
            text TEXT NOT NULL,thumb TEXT,image BLOB NOT NULL);
            INSERT INTO bodies VALUES(1,'一段文本 1',NULL,x'');",
            )
            .unwrap();
        let mut db = open(&path).unwrap();
        db.execute("INSERT INTO favorite_ids VALUES(1,'uid')", [])
            .unwrap();
        add(&mut db, 2);
        let before = list(&db, &Filter::default()).unwrap();
        add(&mut db, 1);
        edit(
            &db,
            Edit::Rename {
                id: 1,
                title: "报告".into(),
            },
            0,
        )
        .unwrap();
        assert_eq!(
            edit(
                &db,
                Edit::Text {
                    id: 1,
                    text: "一段文本 1".into()
                },
                0
            )
            .unwrap(),
            0
        );
        let page = list(&db, &Filter::default()).unwrap();
        let first = &page.items[0];
        assert_eq!((page.total, first.id, first.copies), (2, 1, 2));
        assert_eq!(first.groups, vec!["dev"]);
        assert_eq!(
            db.query_row("SELECT uid FROM favorite_ids WHERE id=1", [], |r| r
                .get::<_, String>(0))
                .unwrap(),
            "uid"
        );
        let filter = Filter {
            max_id: Some(before.max_id),
            ..Default::default()
        };
        assert_eq!(
            edit(
                &db,
                Edit::Clear {
                    filter,
                    protect: false
                },
                10
            )
            .unwrap(),
            1
        );
        assert_eq!(read(&db, 1).unwrap().text, "一段文本 1");
        assert!(edit(
            &db,
            Edit::Batch {
                ids: vec![1, 2],
                group: None,
                remove: false
            },
            11
        )
        .is_err());
        assert_eq!(edit(&db, Edit::Undo { token: 10 }, 0).unwrap(), 1);
        assert_eq!(
            edit(
                &db,
                Edit::Batch {
                    ids: vec![1, 2],
                    group: None,
                    remove: false
                },
                12
            )
            .unwrap(),
            2
        );
        assert_eq!(edit(&db, Edit::Undo { token: 12 }, 0).unwrap(), 2);
        drop(db);
        let db = open(&path).unwrap();
        let f = Filter {
            query: "app:Note type:text 报告 文本".into(),
            ..Default::default()
        };
        assert_eq!(list(&db, &f).unwrap().matched, 1);
        edit(
            &db,
            Edit::Text {
                id: 1,
                text: "SELECT * FROM users".into(),
            },
            0,
        )
        .unwrap();
        assert_eq!(read(&db, 1).unwrap().kind, "code");
        assert_eq!(
            db.query_row("SELECT count(*) FROM favorite_ids", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    #[test]
    fn bounded_history_pages() {
        let tmp = tempfile::tempdir().unwrap();
        let db = open(&tmp.path().join("history")).unwrap();
        db.execute_batch("BEGIN; WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM nums WHERE n<100000)
      INSERT INTO clips(stamp,day,kind,source,format,summary,size) SELECT 1700000000000+n,'2025-01-01','text','Notes','Text','sample',20 FROM nums;
      INSERT INTO bodies SELECT id,'sample '||id,NULL,x'' FROM clips; COMMIT;").unwrap();
        let start = std::time::Instant::now();
        let p = list(&db, &Filter::default()).unwrap();
        assert_eq!(
            (p.total, p.items.len(), p.items[0].id),
            (100000, 48, 100000)
        );
        let first = start.elapsed();
        let start = std::time::Instant::now();
        let snapshot = list(
            &db,
            &Filter {
                thumbnails: true,
                ..Default::default()
            },
        )
        .unwrap()
        .snapshot;
        let build = start.elapsed();
        let start = std::time::Instant::now();
        let last = list(
            &db,
            &Filter {
                thumbnails: true,
                snapshot,
                page: 2083,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(last.items.last().unwrap().id, 1);
        println!(
            "10 万条：卡片快照 {build:?}，跳至末页 {:?}",
            start.elapsed()
        );
        let search = std::time::Instant::now();
        let p = list(
            &db,
            &Filter {
                query: "Sample 998".into(),
                page: 1,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!((p.matched, p.items.len()), (300, 48));
        println!("10 万条：首屏 {first:?}，搜索并翻页 {:?}", search.elapsed());
    }
}
