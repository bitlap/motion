//! 只向系统选择器授权的专用目录写入。先校验对象与完整文件，再原子提交快照索引。
//! 资料库和备份持有独立文件，禁止用硬链接代替副本。
use super::{assemble, err, local, no_link, path, BAD};
use crate::shared::storage::files::save_document_durable;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

static LOCK: Mutex<()> = Mutex::new(());
const INDEX: &str = "motion-backups-v1.json";

#[derive(Serialize, Deserialize)]
struct Snapshot {
    id: String,
    space: String,
    name: String,
    created: u64,
    bytes: u64,
    pinned: bool,
}

fn load(root: &Path) -> Result<Vec<Snapshot>, String> {
    let p = root.join(INDEX);
    no_link(&p)?;
    serde_json::from_slice(&fs::read(p).map_err(err)?).map_err(err)
}

fn save(root: &Path, rows: &[Snapshot]) -> Result<(), String> {
    save_document_durable(root.join(INDEX), serde_json::to_string(rows).map_err(err)?)
}

fn list_ids(data: &Value) -> Result<BTreeSet<String>, String> {
    let mut set = BTreeSet::new();
    for (id, a) in data["assets"].as_object().ok_or(BAD)? {
        if let Some(parts) = a["parts"].as_array() {
            for p in parts {
                set.insert(p.as_str().ok_or(BAD)?.to_string());
            }
        } else {
            set.insert(id.to_string());
        }
    }
    Ok(set)
}

fn verify(root: &Path, data: &Value) -> Result<(), String> {
    for (id, a) in data["assets"].as_object().ok_or(BAD)? {
        let parts: Vec<String> = if a["parts"].is_null() {
            vec![id.to_string()]
        } else {
            serde_json::from_value(a["parts"].clone()).map_err(err)?
        };
        assemble(root, id, a["size"].as_u64().ok_or(BAD)?, &parts, io::sink())?;
    }
    Ok(())
}

fn copy_objects(src: &Path, dst: &Path, data: &Value) -> Result<u64, String> {
    fs::create_dir_all(dst).map_err(err)?;
    no_link(dst)?;
    let mut added = 0;
    for id in list_ids(data)? {
        let dest = path(dst, &id)?;
        if dest.try_exists().map_err(err)? {
            no_link(&dest)?;
            continue;
        }
        let n = no_link(&path(src, &id)?)?.len();
        let mut tmp = tempfile::NamedTempFile::new_in(dst).map_err(err)?;
        assemble(src, &id, n, std::slice::from_ref(&id), &mut tmp)?;
        tmp.as_file().sync_all().map_err(err)?;
        tmp.persist_noclobber(dest).map_err(err)?;
        added += n;
    }
    verify(dst, data)?;
    Ok(added)
}

fn read(root: &Path, id: &str) -> Result<Value, String> {
    let file = path(&root.join("snapshots"), id)?;
    no_link(&file)?;
    let bytes = fs::read(file).map_err(err)?;
    if format!("{:x}", Sha256::digest(&bytes)) != id {
        return Err(BAD.into());
    }
    serde_json::from_slice(&bytes).map_err(err)
}

fn execute(root: &Path, assets: &Path, action: &str, args: Value) -> Result<Value, String> {
    let snapshots = root.join("snapshots");
    let objects = root.join("objects");
    no_link(root)?;
    no_link(&snapshots)?;
    no_link(&objects)?;
    let mut rows = load(root)?;
    if action == "save" {
        let data = &args["workspace"];
        let created = args["created"].as_u64().ok_or(BAD)?;
        let space = args["space"].as_str().ok_or(BAD)?.to_string();
        let name = args["name"].as_str().ok_or(BAD)?.to_string();
        let bytes = serde_json::to_string(&args).map_err(err)?;
        if bytes.len() > 256 * 1024 * 1024 {
            return Err("备份清单过大".into());
        }
        let id = format!("{:x}", Sha256::digest(bytes.as_bytes()));
        let added = copy_objects(assets, &objects, data)?;
        if !rows.iter().any(|r| r.id == id) {
            let size = added + bytes.len() as u64;
            save_document_durable(path(&snapshots, &id)?, bytes)?;
            // 附件已由 copy_objects 校验。再回读落盘的快照，确认摘要一致后才登记成功。
            read(root, &id)?;
            rows.insert(
                0,
                Snapshot {
                    id,
                    space,
                    name,
                    created,
                    bytes: size,
                    pinned: args["pinned"] == true,
                },
            );
            save(root, &rows)?;
        }
    } else if action != "list" {
        let id = args["id"].as_str().ok_or(BAD)?;
        let index = rows.iter().position(|r| r.id == id).ok_or(BAD)?;
        let mut entry = read(root, id)?;
        let data = entry["workspace"].take();
        match action {
            "open" => return Ok(data),
            "verify" => {
                verify(&objects, &data)?;
                return Ok(Value::Null);
            }
            "restore" => {
                verify(&objects, &data)?;
                copy_objects(&objects, assets, &data)?;
                return Ok(Value::Null);
            }
            "pin" => {
                rows[index].pinned = !rows[index].pinned;
                save(root, &rows)?
            }
            "remove" => {
                if rows[index].pinned {
                    return Err("请先取消永久保留".into());
                }
                rows.remove(index);
                // 仅回收被删除快照曾引用、其余快照均不需要的对象。损坏的清单会阻止清理。
                let mut unused = list_ids(&data)?;
                for row in &rows {
                    for hash in list_ids(&read(root, &row.id)?["workspace"])? {
                        unused.remove(&hash);
                    }
                }
                save(root, &rows)?;
                fs::remove_file(path(&snapshots, id)?).map_err(err)?;
                for hash in unused {
                    let file = path(&objects, &hash)?;
                    if file.try_exists().map_err(err)? {
                        no_link(&file)?;
                        fs::remove_file(file).map_err(err)?;
                    }
                }
            }
            _ => return Err(BAD.into()),
        }
    }
    let mut size = no_link(&root.join(INDEX))?.len();
    for dir in [objects, snapshots] {
        for item in fs::read_dir(dir).map_err(err)? {
            let f = item.map_err(err)?;
            if f.file_type().map_err(err)?.is_file() {
                size += f.metadata().map_err(err)?.len();
            }
        }
    }
    Ok(json!({"directory":root,"rows":rows,"size":size}))
}

#[tauri::command]
pub(crate) async fn local_backup(
    window: WebviewWindow,
    action: String,
    args: Value,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err(BAD.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        let config = local::config_directory(app)?;
        let library = local::library(app)?.canonicalize().map_err(err)?;
        let setting = config.join("backup-directory.json");
        let choose = action == "choose";
        let selected = if choose {
            let Some(dir) = app.dialog().file().blocking_pick_folder() else {
                return Ok(Value::Null);
            };
            let dir = dir.into_path().map_err(err)?.canonicalize().map_err(err)?;
            #[cfg(all(target_os = "macos", feature = "macos-app-store"))]
            crate::platform::macos::sandbox::remember(&config, &dir)?;
            dir
        } else {
            if !setting.try_exists().map_err(err)? {
                return if action == "list" {
                    Ok(Value::Null)
                } else {
                    Err(BAD.into())
                };
            }
            let p: PathBuf =
                serde_json::from_slice(&fs::read(&setting).map_err(err)?).map_err(err)?;
            #[cfg(all(target_os = "macos", feature = "macos-app-store"))]
            let p = crate::platform::macos::sandbox::restore(&config, &p)?;
            p
        };
        let _guard = LOCK.lock().map_err(err)?;
        let parent = selected.canonicalize().map_err(err)?;
        let root = parent.join("Motion Backups");
        if root.starts_with(&library)
            || library.starts_with(&root)
            || root.starts_with(config.canonicalize().map_err(err)?)
        {
            return Err("请选择资料库和配置目录以外的位置".into());
        }
        if choose && !root.try_exists().map_err(err)? {
            fs::create_dir(&root).map_err(err)?;
            for name in ["objects", "snapshots"] {
                fs::create_dir(root.join(name)).map_err(err)?;
            }
            save(&root, &[])?;
        }
        no_link(&root)?;
        // 外接磁盘、跨进程和重复打开同一目录时不允许并发更新索引。
        let lock = root.join(".motion-backup.lock");
        if lock.try_exists().map_err(err)? {
            no_link(&lock)?;
        }
        let handle = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(lock)
            .map_err(err)?;
        handle.try_lock().map_err(err)?;
        let result = execute(
            &root,
            &library.join("assets"),
            if choose { "list" } else { &action },
            args,
        )?;
        if choose {
            save_document_durable(setting, serde_json::to_string(&selected).map_err(err)?)?;
        }
        Ok(result)
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn independent_objects_and_corruption_guard() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        for d in ["snapshots", "objects", "assets"] {
            fs::create_dir(root.join(d)).unwrap();
        }
        save(root, &[]).unwrap();
        let assets = root.join("assets");
        let hash = format!("{:x}", Sha256::digest(b"ok"));
        fs::write(assets.join(&hash), b"ok").unwrap();
        let mut input = json!({"created":1,"space":"a","name":"Test","workspace":{"assets":{&hash:{"size":2}}}});
        let call = |name, args| execute(root, &assets, name, args);
        call("save", input.clone()).unwrap();
        input["created"] = json!(2);
        let state = call("save", input).unwrap();
        let rows = &state["rows"];
        assert_eq!(rows.as_array().unwrap().len(), 2);
        let id = json!({"id":rows[0]["id"]});
        call("remove", json!({"id":rows[1]["id"]})).unwrap();
        fs::remove_file(assets.join(&hash)).unwrap();
        call("restore", id.clone()).unwrap();
        fs::write(root.join("objects").join(&hash), b"bad").unwrap();
        assert!(call("restore", id).is_err());
        assert_eq!(fs::read(assets.join(hash)).unwrap(), b"ok");
    }
}
