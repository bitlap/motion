//! 本机历史独立于资料库。列表、统计只读索引与摘要，图片和原文按 ID 单独读取。
use rusqlite::{params, params_from_iter, types::Value, Connection, Result};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::Path};

pub const LIMIT: i64 = 48;

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Filter {
    query: String,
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
    groups: Vec<String>,
    size: i64,
    thumb: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    items: Vec<Item>,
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
}
pub struct Body {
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
    Ok(db)
}

pub fn insert(db: &mut Connection, entry: Entry, stamp: i64) -> Result<()> {
    let tx = db.transaction()?;
    let summary = entry.text.chars().take(240).collect::<String>();
    let size = (entry.text.len() + entry.image.len()) as i64;
    tx.execute(
        "INSERT INTO clips(stamp,day,kind,format,source,summary,size)
      VALUES(?1,date(?1/1000,'unixepoch','localtime'),?2,?3,?4,?5,?6)",
        params![stamp, entry.kind, entry.format, entry.source, summary, size],
    )?;
    tx.execute(
        "INSERT INTO bodies(id,text,image,thumb) VALUES(?1,?2,?3,?4)",
        params![tx.last_insert_rowid(), entry.text, entry.image, entry.thumb],
    )?;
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
        "SELECT kind,text,image FROM clips JOIN bodies USING(id) WHERE id=?1 AND removed=0",
        [id],
        |row| {
            Ok(Body {
                kind: row.get(0)?,
                text: row.get(1)?,
                image: row.get(2)?,
            })
        },
    )
}

// 清理与展示复用筛选条件。提交前限定快照最大 ID，确认期间新复制的内容不会被清理。
impl Filter {
    fn clause(&self) -> (String, Vec<Value>) {
        let mut sql = "removed=0".to_owned();
        let mut args = vec![];
        for (column, v) in [
            ("stamp>=", self.since),
            ("stamp<", self.until),
            ("id<=", self.max_id),
        ] {
            if let Some(n) = v {
                sql += &format!(" AND {column}?");
                args.push(Value::Integer(n));
            }
        }
        for (column, v) in [("kind", &self.kind), ("day", &self.day)] {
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
        let needle = self.query.trim().to_lowercase();
        if !needle.is_empty() {
            sql+=" AND (instr(lower(source||' '||format),?) OR id IN (SELECT id FROM bodies WHERE instr(lower(text),?)))";
            args.push(Value::Text(needle.clone()));
            args.push(Value::Text(needle));
        }
        (sql, args)
    }
}

pub fn list(db: &Connection, f: &Filter) -> Result<Page> {
    let (sql, args) = f.clause();
    let (total, today, favorites, max_id) = db.query_row(
        "SELECT count(*),
        count(CASE WHEN day=date('now','localtime') THEN 1 END),
        count(CASE WHEN groups!='[]' THEN 1 END),coalesce(max(id),0) FROM clips WHERE removed=0",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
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
    let page = f.page.clamp(0, (matched - 1).max(0) / LIMIT);
    let offset = page * LIMIT;
    let mut icons = BTreeMap::new();
    let thumb = if f.thumbnails {
        "(SELECT thumb FROM bodies WHERE bodies.id=clips.id)"
    } else {
        "NULL"
    };
    let mut stmt = db.prepare(&format!(
        "SELECT id,stamp,day,kind,source,format,summary,groups,size,{thumb}
         FROM clips WHERE {sql} ORDER BY id DESC LIMIT {LIMIT} OFFSET {offset}"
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
            })
        })?
        .collect::<Result<Vec<_>>>()?;
    Ok(Page {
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
    Star { id: i64, groups: Vec<String> },
    Delete { id: i64 },
    Clear { filter: Filter, protect: bool },
    Undo { token: i64 },
}

pub fn edit(db: &Connection, edit: Edit, token: i64) -> Result<usize> {
    match edit {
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
                text: "一段文本".into(),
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
        assert_eq!((p.matched, p.items.len()), (111, 48));
        println!("10 万条：首屏 {first:?}，搜索并翻页 {:?}", search.elapsed());
    }
}
