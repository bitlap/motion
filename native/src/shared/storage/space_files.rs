//! 空间文件。只接收系统选择器授予的路径和资料库内的内容摘要。
//! 分块文件与普通附件共用 assets，文件名和层级不参与物理路径构造。
pub(crate) mod vault;

#[cfg(target_os = "macos")]
#[tauri::command]
pub(crate) async fn search_pdf(
    window: WebviewWindow,
    id: String,
    size: u64,
    parts: Vec<String>,
) -> Result<String, String> {
    if window.label() != "main" || size > 16 * 1024 * 1024 {
        return Err(BAD.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut data = Vec::new();
        assemble(
            &local::library(window.app_handle())?.join("assets"),
            &id,
            size,
            &parts,
            &mut data,
        )?;
        crate::platform::macos::pdf_search::text(data).ok_or_else(|| BAD.into())
    })
    .await
    .map_err(err)?
}
use super::{local, SAVE_LOCK};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
use tauri::{Manager, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

const CHUNK: usize = 8 * 1024 * 1024;
const MAX: u64 = 1024 * 1024 * 1024;
const BAD: &str = "文件内容校验失败";
fn err(e: impl ToString) -> String {
    e.to_string()
}

#[derive(Serialize)]
pub(crate) struct Entry {
    path: Vec<String>,
    id: Option<String>,
    size: u64,
    parts: Option<Vec<String>>,
}

fn path(root: &Path, id: &str) -> Result<PathBuf, String> {
    if id.len() != 64 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(BAD.into());
    }
    Ok(root.join(id))
}

fn no_link(p: &Path) -> Result<fs::Metadata, String> {
    let meta = fs::symlink_metadata(p).map_err(err)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(BAD.into());
        }
    }
    if meta.is_symlink() {
        return Err(BAD.into());
    }
    Ok(meta)
}

fn save_part(root: &Path, bytes: &[u8]) -> Result<String, String> {
    let id = format!("{:x}", Sha256::digest(bytes));
    let dest = path(root, &id)?;
    let _lock = SAVE_LOCK.lock().map_err(err)?;
    fs::create_dir_all(root).map_err(err)?;
    no_link(root)?;
    if dest.exists() {
        let meta = no_link(&dest)?;
        if !meta.is_file() {
            return Err(BAD.into());
        }
        if meta.len() == bytes.len() as u64 && fs::read(&dest).map_err(err)? == bytes {
            return Ok(id);
        }
    }
    let mut pending = tempfile::NamedTempFile::new_in(root).map_err(err)?;
    pending.write_all(bytes).map_err(err)?;
    pending.as_file().sync_all().map_err(err)?;
    pending.persist(dest).map_err(err)?;
    Ok(id)
}

fn import(
    root: &Path,
    source: &Path,
    names: Vec<String>,
    expected: Option<u64>,
) -> Result<Entry, String> {
    let meta = no_link(source)?;
    if meta.is_file().then_some(meta.len()) != expected {
        return Err("导入期间文件已变化，请重试".into());
    }
    if meta.is_dir() {
        return Ok(Entry {
            path: names,
            id: None,
            size: 0,
            parts: None,
        });
    }
    if !meta.is_file() {
        return Err("不支持该文件类型".into());
    }
    let size = meta.len();
    if size > MAX {
        return Err("单个文件不能超过 1 GB".into());
    }
    let mut input = File::open(source).map_err(err)?;
    let mut remaining = size;
    let mut buf = vec![0; CHUNK.min(size as usize)];
    let mut hash = Sha256::new();
    let mut parts = Vec::new();
    loop {
        let n = buf.len().min(remaining as usize);
        input.read_exact(&mut buf[..n]).map_err(err)?;
        hash.update(&buf[..n]);
        parts.push(save_part(root, &buf[..n])?);
        remaining -= n as u64;
        if remaining == 0 {
            break;
        }
    }
    if input.read(&mut [0]).map_err(err)? != 0
        || meta.modified().ok() != input.metadata().map_err(err)?.modified().ok()
    {
        return Err("导入期间文件已变化，请重试".into());
    }
    Ok(Entry {
        path: names,
        id: Some(format!("{:x}", hash.finalize())),
        size,
        parts: (parts.len() > 1).then_some(parts),
    })
}

// 先固定本次选择的清单，只读取元数据。确认前不创建附件，确认后不纳入新出现的文件。
fn import_selected(
    root: &Path,
    mut pending: Vec<(PathBuf, Vec<String>)>,
    confirm: impl FnOnce(usize, u64) -> Result<bool, String>,
) -> Result<Vec<Entry>, String> {
    let mut plan = Vec::new();
    let mut count = 0;
    let mut bytes = 0;
    while let Some((p, mut names)) = pending.pop() {
        if names.len() >= 256 || plan.len() >= 100_000 {
            return Err("请分批导入文件夹".into());
        }
        names.push(
            p.file_name()
                .and_then(|s| s.to_str())
                .ok_or(BAD)?
                .to_owned(),
        );
        let meta = no_link(&p)?;
        if meta.is_dir() {
            for item in fs::read_dir(&p).map_err(err)? {
                pending.push((item.map_err(err)?.path(), names.clone()));
            }
        } else if !meta.is_file() {
            return Err("不支持该文件类型".into());
        } else if meta.len() > MAX {
            return Err("单个文件不能超过 1 GB".into());
        } else {
            count += 1;
            bytes += meta.len();
        }
        plan.push((p, names, meta.is_file().then_some(meta.len())));
    }
    if (count > 500 || bytes > MAX) && !confirm(count, bytes)? {
        return Ok(Vec::new());
    }
    plan.into_iter()
        .map(|(source, names, expected)| import(root, &source, names, expected))
        .collect()
}

#[tauri::command]
pub(crate) async fn pick_space_files(
    window: WebviewWindow,
    folder: bool,
    locale: String,
) -> Result<Vec<Entry>, String> {
    if window.label() != "main" {
        return Err("window".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        let dialog = app.dialog().file();
        let chosen = if folder {
            dialog.blocking_pick_folder().map(|p| vec![p])
        } else {
            dialog.blocking_pick_files()
        };
        let root = local::library(app)?.join("assets");
        let mut pending = Vec::new();
        for file in chosen.unwrap_or_default() {
            let p = file.into_path().map_err(err)?;
            if root.starts_with(fs::canonicalize(&p).map_err(err)?) {
                return Err("不能导入资料库所在目录".into());
            }
            pending.push((p, Vec::new()));
        }
        let result = import_selected(&root, pending, |count, bytes| {
            if !folder {
                return Ok(true);
            }
            let size = if bytes >= MAX {
                format!("{:.2} GB", bytes as f64 / MAX as f64)
            } else if bytes >= 1024 * 1024 {
                format!("{:.1} MB", bytes as f64 / 1048576.)
            } else if bytes >= 1024 {
                format!("{:.1} KB", bytes as f64 / 1024.)
            } else {
                format!("{bytes} B")
            };
            let (message, yes, no) = if locale == "en" {
                (
                    format!("Copy {count} files ({size}) into the Motion library?"),
                    "Import",
                    "Cancel",
                )
            } else {
                (
                    format!("将复制 {count} 个文件（共 {size}）到 Motion 资料库，继续导入吗？"),
                    "继续导入",
                    "取消",
                )
            };
            let accepted = app
                .dialog()
                .message(message)
                .title("Motion")
                .parent(&window)
                .buttons(MessageDialogButtons::OkCancelCustom(yes.into(), no.into()))
                .blocking_show();
            if accepted && local::library(app)?.join("assets") != root {
                return Err("资料库已变化，请重新选择".into());
            }
            Ok(accepted)
        })?;
        if local::library(app)?.join("assets") != root {
            return Err("资料库已变化，请重新选择".into());
        }
        Ok(result)
    })
    .await
    .map_err(err)?
}

// 按顺序验证每个分片和整文件。失败时仅丢弃临时副本，绝不截断用户的目标文件。
fn assemble(
    root: &Path,
    id: &str,
    size: u64,
    parts: &[String],
    mut out: impl Write,
) -> Result<(), String> {
    if size > MAX || parts.is_empty() || parts.len() > 128 {
        return Err(BAD.into());
    }
    no_link(root)?;
    let mut total = 0u64;
    let mut hash = Sha256::new();
    let mut buf = [0u8; 65536];
    for part in parts {
        let src = path(root, part)?;
        let meta = no_link(&src)?;
        if !meta.is_file() || total + meta.len() > size {
            return Err(BAD.into());
        }
        let mut f = File::open(src).map_err(err)?;
        let mut digest = Sha256::new();
        loop {
            let n = f.read(&mut buf).map_err(err)?;
            if n == 0 {
                break;
            }
            total += n as u64;
            if total > size {
                return Err(BAD.into());
            }
            digest.update(&buf[..n]);
            hash.update(&buf[..n]);
            out.write_all(&buf[..n]).map_err(err)?;
        }
        if format!("{:x}", digest.finalize()) != *part {
            return Err(BAD.into());
        }
    }
    if total != size || format!("{:x}", hash.finalize()) != id {
        return Err(BAD.into());
    }
    Ok(())
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub(crate) async fn pdf_thumbnail(
    window: WebviewWindow,
    id: String,
    size: u64,
    parts: Vec<String>,
) -> Result<tauri::ipc::Response, String> {
    if window.label() != "main" || size > 64 * 1024 * 1024 {
        return Err(BAD.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let root = local::library(window.app_handle())?.join("assets");
        let mut bytes = Vec::with_capacity(size as usize);
        assemble(&root, &id, size, &parts, &mut bytes)?;
        crate::platform::desktop::pdf::thumbnail(&bytes)
            .map(tauri::ipc::Response::new)
            .map_err(err)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub(crate) async fn space_file_output(
    window: WebviewWindow,
    id: String,
    size: u64,
    parts: Vec<String>,
    name: String,
    action: String,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("window".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        let library = local::library(app)?;
        let root = library.join("assets");
        if action == "verify" {
            return assemble(&root, &id, size, &parts, io::sink()).map(|_| true);
        }
        let name = name.replace(|c: char| c.is_control() || "/\\:*?\"<>|".contains(c), "_");
        if action == "save" {
            let Some(dest) = app
                .dialog()
                .file()
                .set_file_name(&name)
                .blocking_save_file()
            else {
                return Ok(false);
            };
            let dest = dest.into_path().map_err(err)?;
            let parent = dest.parent().ok_or(BAD)?.canonicalize().map_err(err)?;
            if parent.starts_with(library.canonicalize().map_err(err)?)
                || parent.starts_with(local::config_directory(app)?.canonicalize().map_err(err)?)
            {
                return Err("请选择资料库和配置目录以外的位置".into());
            }
            let mut pending = tempfile::NamedTempFile::new_in(parent).map_err(err)?;
            assemble(&root, &id, size, &parts, &mut pending)?;
            pending.as_file().sync_all().map_err(err)?;
            pending.persist(dest).map_err(err)?;
            return Ok(true);
        }
        if action != "preview" {
            return Err(BAD.into());
        }
        preview(
            &root,
            &id,
            size,
            &parts,
            &name,
            &local::config_directory(app)?,
        )
    })
    .await
    .map_err(err)?
}

fn preview(
    root: &Path,
    id: &str,
    size: u64,
    parts: &[String],
    name: &str,
    _config: &Path,
) -> Result<bool, String> {
    let ext = Path::new(name)
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(
        ext.as_str(),
        "pdf"
            | "docx"
            | "doc"
            | "xlsx"
            | "xls"
            | "pptx"
            | "ppt"
            | "key"
            | "pages"
            | "numbers"
            | "rtf"
            | "epub"
            | "psd"
            | "heic"
            | "tiff"
            | "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "mp4"
            | "mov"
            | "mp3"
            | "wav"
            | "m4a"
            | "flac"
            | "webm"
            | "m4v"
            | "bmp"
            | "avif"
    ) {
        return Err("暂不支持系统预览".into());
    }
    #[cfg(target_os = "windows")]
    let dir = {
        let cache = _config.join("cache");
        fs::create_dir_all(&cache).map_err(err)?;
        no_link(&cache)?;
        tempfile::tempdir_in(cache).map_err(err)?
    };
    #[cfg(not(target_os = "windows"))]
    let dir = tempfile::tempdir().map_err(err)?;
    let dest = dir.path().join(format!("Motion.{ext}"));
    let mut f = File::create(&dest).map_err(err)?;
    assemble(root, id, size, parts, &mut f)?;
    drop(f);
    #[cfg(target_os = "macos")]
    {
        let status = std::process::Command::new("/usr/bin/qlmanage")
            .arg("-p")
            .arg(&dest)
            .status()
            .map_err(err)?;
        if status.success() {
            return Ok(true);
        }
    }
    #[cfg(target_os = "windows")]
    {
        // 只展示副本所在位置，不执行附件或解析用户提供的命令行。
        std::process::Command::new("explorer.exe")
            .arg("/select,")
            .arg(&dest)
            .spawn()
            .map_err(err)?;
        let _ = dir.keep();
        return Ok(true);
    }
    #[cfg(not(target_os = "windows"))]
    Err("暂不支持系统预览".into())
}

// 大空间备份按摘要排序写入一次。每个对象大小由清单确定，恢复时不需要解压到内存。
fn backup(root: &Path, manifest: &str, out: &mut impl Write) -> Result<(), String> {
    if manifest.len() > 256 * 1024 * 1024 {
        return Err(BAD.into());
    }
    let data: serde_json::Value = serde_json::from_str(manifest).map_err(err)?;
    let mut ids = std::collections::BTreeSet::new();
    for (id, asset) in data["assets"].as_object().ok_or(BAD)? {
        if let Some(parts) = asset["parts"].as_array() {
            for p in parts {
                ids.insert(p.as_str().ok_or(BAD)?);
            }
        } else {
            ids.insert(id.as_str());
        }
    }
    out.write_all(b"MOTION01").map_err(err)?;
    out.write_all(&(manifest.len() as u32).to_le_bytes())
        .map_err(err)?;
    out.write_all(manifest.as_bytes()).map_err(err)?;
    for id in ids {
        let size = no_link(&path(root, id)?)?.len();
        out.write_all(&size.to_le_bytes()).map_err(err)?;
        assemble(root, id, size, &[id.to_string()], &mut *out)?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn save_space_backup(
    window: WebviewWindow,
    manifest: String,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("window".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        let library = local::library(app)?;
        let Some(dest) = app
            .dialog()
            .file()
            .set_file_name("Motion.motion")
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let dest = dest.into_path().map_err(err)?;
        let parent = dest.parent().ok_or(BAD)?.canonicalize().map_err(err)?;
        if parent.starts_with(library.canonicalize().map_err(err)?)
            || parent.starts_with(local::config_directory(app)?.canonicalize().map_err(err)?)
        {
            return Err("请选择资料库和配置目录以外的位置".into());
        }
        let mut pending = tempfile::NamedTempFile::new_in(parent).map_err(err)?;
        backup(&library.join("assets"), &manifest, &mut pending)?;
        pending.as_file().sync_all().map_err(err)?;
        pending.persist(dest).map_err(err)?;
        Ok(true)
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn folder_confirmation_precedes_all_writes() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("assets");
        let src = d.path().join("folder");
        let sub = src.join("sub");
        fs::create_dir_all(&sub).unwrap();
        let pick = || vec![(src.clone(), vec![])];
        let big = File::create(sub.join("big")).unwrap();
        big.set_len(MAX).unwrap();
        fs::write(src.join("small"), [1]).unwrap();
        assert!(import_selected(&root, pick(), |count, bytes| {
            assert_eq!((count, bytes), (2, MAX + 1));
            Ok(false)
        })
        .unwrap()
        .is_empty());
        assert!(!root.exists());
        big.set_len(0).unwrap();
        for i in 0..499 {
            File::create(sub.join(i.to_string())).unwrap();
        }
        let entries = import_selected(&root, pick(), |count, bytes| {
            assert_eq!((count, bytes), (501, 1));
            assert!(!root.exists());
            Ok(true)
        })
        .unwrap();
        assert_eq!(entries.len(), 503);
    }

    #[test]
    fn chunks_round_trip_and_refuse_damage() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("data");
        let root = d.path().join("assets");
        let data = vec![42; CHUNK + 13];
        fs::write(&src, &data).unwrap();
        let file = import(&root, &src, vec![], Some(data.len() as u64)).unwrap();
        let id = file.id.unwrap();
        let parts = file.parts.unwrap();
        assert_eq!(parts.len(), 2);
        let mut out = Vec::new();
        assemble(&root, &id, file.size, &parts, &mut out).unwrap();
        assert_eq!(out, data);
        let manifest = serde_json::json!({"assets":{(id.clone()):{"parts":parts}}}).to_string();
        let mut packed = vec![];
        backup(&root, &manifest, &mut packed).unwrap();
        assert_eq!(&packed[..8], b"MOTION01");
        assert_eq!(packed.len(), 12 + manifest.len() + 16 + data.len());
        fs::write(root.join(&parts[1]), b"corrupt").unwrap();
        assert!(assemble(&root, &id, file.size, &parts, io::sink()).is_err());
        assert!(assemble(&root, &id, file.size, &["../data".into()], io::sink()).is_err());
        File::create(&src).unwrap().set_len(MAX + 1).unwrap();
        assert!(import(&root, &src, vec![], Some(MAX + 1)).is_err());
    }
}
