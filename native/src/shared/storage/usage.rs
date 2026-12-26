//! 只统计当前资料库与 Motion 管理的扩展、缓存。按文件长度计数，不读取正文和附件内容。
use super::{local, SAVE_LOCK};
use serde::Serialize;
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tauri::{Manager, WebviewWindow};

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Usage {
    documents: u64,
    assets: u64,
    clipboard: u64,
    extensions: u64,
    cache: u64,
    extension_directory: Option<PathBuf>,
}

// 目录由后端固定。扫描与清理都跳过符号链接，容忍 SQLite 临时文件在扫描期间消失。
fn visit(root: &Path, mut file: impl FnMut(&Path, u64) -> io::Result<()>) -> io::Result<()> {
    let mut pending = vec![root.to_owned()];
    while let Some(path) = pending.pop() {
        let meta = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            Err(err) if err.kind() == io::ErrorKind::NotFound => continue,
            Err(err) => return Err(err),
        };
        // Windows 目录联接也可以指向缓存根目录之外。
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            const REPARSE_POINT: u32 = 0x400;
            if meta.file_attributes() & REPARSE_POINT != 0 {
                continue;
            }
        }
        if meta.is_dir() {
            for entry in fs::read_dir(path)? {
                pending.push(entry?.path());
            }
        } else if meta.is_file() {
            file(&path, meta.len())?;
        }
    }
    Ok(())
}

fn cache_file(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    let Some((region, year)) = name.strip_suffix(".json").and_then(|s| s.split_once('-')) else {
        return false;
    };
    matches!(region, "CN" | "GB")
        && year.len() == 4
        && year
            .parse::<u16>()
            .is_ok_and(|y| (2022..=2100).contains(&y))
}

fn measure(config: &Path, library: &Path, extensions: Option<PathBuf>) -> io::Result<Usage> {
    let mut usage = Usage::default();
    let assets = library.join("assets");
    visit(library, |path, size| {
        if path.starts_with(&assets) {
            usage.assets += size;
        } else {
            usage.documents += size;
        }
        Ok(())
    })?;
    visit(&config.join("cache"), |_, size| {
        usage.cache += size;
        Ok(())
    })?;
    if let Some(root) = &extensions {
        let clipboard = root.join("clipboard");
        let holidays = root.join("calendar/holidays");
        visit(root, |path, size| {
            if path.starts_with(&clipboard) {
                usage.clipboard += size;
            } else if path.parent() == Some(&holidays) && cache_file(path) {
                usage.cache += size;
            } else {
                usage.extensions += size;
            }
            Ok(())
        })?;
    }
    usage.extension_directory = extensions;
    Ok(usage)
}

fn clear(config: &Path, extensions: Option<&Path>) -> io::Result<u64> {
    let mut bytes = 0;
    let mut remove = |path: &Path, size| {
        fs::remove_file(path)?;
        bytes += size;
        Ok(())
    };
    visit(&config.join("cache"), &mut remove)?;
    if let Some(root) = extensions {
        // 与统计使用相同的文件白名单。逐层访问，避免跟随被替换的 calendar 目录链接。
        let holidays = root.join("calendar/holidays");
        visit(root, |path, size| {
            if path.parent() == Some(&holidays) && cache_file(path) {
                remove(path, size)?;
            }
            Ok(())
        })?;
    }
    Ok(bytes)
}

#[tauri::command]
pub(crate) async fn storage_usage(window: WebviewWindow) -> Result<Usage, String> {
    if window.label() != "main" {
        return Err("window".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        let config = local::config_directory(app)?;
        let library = {
            let _save = SAVE_LOCK.lock().map_err(|_| "directory")?;
            local::library(app)?
        };
        #[cfg(target_os = "macos")]
        let root = {
            let _guard = super::extensions::LOCK.lock().map_err(|_| "directory")?;
            Some(super::extensions::active_root(&config)?)
        };
        #[cfg(not(target_os = "macos"))]
        let root = None;
        measure(&config, &library, root).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "directory")?
}

#[tauri::command]
pub(crate) async fn clear_storage_cache(window: WebviewWindow) -> Result<u64, String> {
    if window.label() != "main" {
        return Err("window".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let config = local::config_directory(window.app_handle())?;
        #[cfg(target_os = "macos")]
        let _guard = super::extensions::LOCK.lock().map_err(|_| "directory")?;
        #[cfg(target_os = "macos")]
        let root = Some(super::extensions::active_root(&config)?);
        #[cfg(not(target_os = "macos"))]
        let root: Option<PathBuf> = None;
        clear(&config, root.as_deref()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "directory")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleanup_matches_estimate_and_leaves_private_data_untouched() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path();
        let lib = base.join("library");
        let ext = base.join("extensions");
        for file in [
            "cache/img/preview",
            "library/assets/id",
            "library/workspace.json",
            "extensions/calendar/holidays/CN-2027.json",
            "extensions/calendar/holidays/notes.json",
            "extensions/calendar/settings.json",
            "extensions/clipboard/history.sqlite3",
            "extensions/clipboard/history.sqlite3-wal",
            "logs/run.log",
            "settings.json",
        ] {
            let path = base.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"123").unwrap();
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(&lib, base.join("cache/link")).unwrap();
        let usage = || measure(base, &lib, Some(ext.clone())).unwrap();
        let stats = usage();
        assert_eq!(
            (
                stats.documents,
                stats.assets,
                stats.clipboard,
                stats.extensions,
                stats.cache
            ),
            (3, 3, 6, 6, 6)
        );
        assert_eq!(clear(base, Some(&ext)).unwrap(), stats.cache);
        assert_eq!(clear(base, Some(&ext)).unwrap(), 0);
        let after = usage();
        assert_eq!(
            (
                after.documents,
                after.assets,
                after.clipboard,
                after.extensions,
                after.cache
            ),
            (3, 3, 6, 6, 0)
        );
        assert!(base.join("settings.json").exists() && base.join("logs/run.log").exists());
    }
}
