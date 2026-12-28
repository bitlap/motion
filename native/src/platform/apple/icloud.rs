//! iCloud 与 COS / S3 共用不可变快照和设备版本记录。
//! 工作资料库保留在本地，避免系统同步替换正在使用的数据文件。
use crate::shared::sync::keys;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
};
use tauri::ipc::{InvokeBody, Request, Response};

const LIMIT: usize = 256 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    available: bool,
    scope: Option<String>,
    message: String,
}

mod native {
    use super::*;
    use block2::RcBlock;
    use objc2_foundation::{
        NSFileCoordinator, NSFileCoordinatorReadingOptions, NSFileCoordinatorWritingOptions,
        NSFileManager, NSKeyedArchiver, NSString, NSURL,
    };
    use std::cell::RefCell;

    const CONTAINER: &str = "iCloud.org.bitlap.motion";

    pub fn container() -> Result<(PathBuf, String), String> {
        let manager = NSFileManager::defaultManager();
        let token = manager
            .ubiquityIdentityToken()
            .ok_or("请在系统设置中登录 Apple 账户，并开启 iCloud 云盘。")?;
        // Apple 身份令牌支持 NSCoding；归档后取摘要，为本地同步记录区分账户。
        // 不使用只在当前进程有效的指针或哈希。
        let identity = unsafe {
            NSKeyedArchiver::archivedDataWithRootObject_requiringSecureCoding_error(&token, false)
        }
        .map_err(|e| e.to_string())?;
        let scope = format!("{CONTAINER}:{:x}", Sha256::digest(identity.to_vec()));
        let url = manager
            .URLForUbiquityContainerIdentifier(Some(&NSString::from_str(CONTAINER)))
            .ok_or("无法访问 Motion 的 iCloud 容器，请确认应用已配置 iCloud 权限并正确签名。")?;
        let path = url.path().ok_or("iCloud 目录不可用")?;
        Ok((
            PathBuf::from(path.to_string()).join("Documents/sync-v1"),
            scope,
        ))
    }

    pub fn coordinate<T>(
        path: &Path,
        write: bool,
        action: impl Fn(&Path) -> Result<T, String>,
    ) -> Result<T, String> {
        let url =
            NSURL::fileURLWithPath(&NSString::from_str(path.to_str().ok_or("iCloud 路径无效")?));
        let coordinator = NSFileCoordinator::new();
        let result = RefCell::new(None);
        let accessor = RcBlock::new(|value: std::ptr::NonNull<NSURL>| {
            // 此 URL 仅在 NSFileCoordinator 的同步回调期间有效。
            let coordinated = unsafe { value.as_ref() }.path();
            *result.borrow_mut() = Some(
                coordinated
                    .ok_or_else(|| "iCloud 路径不可用".to_string())
                    .and_then(|p| action(Path::new(&p.to_string()))),
            );
        });
        let mut error = None;
        if write {
            coordinator.coordinateWritingItemAtURL_options_error_byAccessor(
                &url,
                NSFileCoordinatorWritingOptions::ForReplacing,
                Some(&mut error),
                &accessor,
            );
        } else {
            if NSFileManager::defaultManager().isUbiquitousItemAtURL(&url)
                || placeholder(path).exists()
            {
                NSFileManager::defaultManager()
                    .startDownloadingUbiquitousItemAtURL_error(&url)
                    .map_err(|e| e.to_string())?;
            }
            coordinator.coordinateReadingItemAtURL_options_error_byAccessor(
                &url,
                NSFileCoordinatorReadingOptions::empty(),
                Some(&mut error),
                &accessor,
            );
        }
        if let Some(error) = error {
            return Err(error.to_string());
        }
        drop(accessor);
        result
            .into_inner()
            .ok_or_else(|| "iCloud 正在准备文件，请稍后重试".to_string())?
    }
}

fn container() -> Result<(PathBuf, String), String> {
    objc2::rc::autoreleasepool(|_| native::container())
}

fn coordinate<T>(
    path: &Path,
    write: bool,
    action: impl Fn(&Path) -> Result<T, String>,
) -> Result<T, String> {
    objc2::rc::autoreleasepool(|_| native::coordinate(path, write, action))
}

fn placeholder(path: &Path) -> PathBuf {
    path.with_file_name(format!(
        ".{}.icloud",
        path.file_name().unwrap_or_default().to_string_lossy()
    ))
}

fn checked_path(root: &Path, key: &str) -> Result<PathBuf, String> {
    if !(keys::head_key(key) || keys::extension_head(key)) && keys::blob_hash(key).is_none() {
        return Err("iCloud 同步对象标识无效".into());
    }
    let mut path = root.to_path_buf();
    for part in key.split('/') {
        path.push(part);
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Err("iCloud 同步目录不能包含符号链接".into())
            }
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    Ok(path)
}

fn validate_bytes(key: &str, bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > LIMIT {
        return Err("iCloud 同步对象超过大小限制".into());
    }
    if let Some(hash) = keys::blob_hash(key) {
        if format!("{:x}", Sha256::digest(bytes)) != hash {
            return Err("iCloud 同步对象校验失败".into());
        }
    } else if !(keys::head_key(key) || keys::extension_head(key))
        || serde_json::from_slice::<serde_json::Value>(bytes).is_err()
    {
        return Err("iCloud 同步记录格式无效".into());
    }
    Ok(())
}

/// 每次操作重新核对账户作用域，阻止连接后切换系统账户时继续向新账户读写。
fn root_for(scope: &str) -> Result<PathBuf, String> {
    let (root, current) = container()?;
    if current != scope {
        return Err("iCloud 账户已更改，请重新连接 iCloud 同步".into());
    }
    for directory in [root.parent().ok_or("iCloud 目录不可用")?, root.as_path()] {
        match fs::symlink_metadata(directory) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Err("iCloud 同步目录不能包含符号链接".into())
            }
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    fs::canonicalize(root).map_err(|e| e.to_string())
}

#[cfg(any(not(target_os = "ios"), test))]
fn list_heads(root: &Path) -> Result<Vec<String>, String> {
    let mut heads = Vec::new();
    for space in fs::read_dir(root).map_err(|e| e.to_string())? {
        let space = space.map_err(|e| e.to_string())?;
        if !space.file_type().map_err(|e| e.to_string())?.is_dir() {
            continue;
        }
        let id = space.file_name().to_string_lossy().into_owned();
        // 访问 devices 子目录前先校验同步对象路径。
        let probe = checked_path(root, &format!("{id}/devices/probe.json"));
        if probe.is_err() {
            continue;
        }
        heads.extend(device_heads(root, &id)?);
    }
    heads.sort();
    heads.dedup();
    Ok(heads)
}

#[cfg(any(not(target_os = "ios"), test))]
fn device_heads(root: &Path, id: &str) -> Result<Vec<String>, String> {
    checked_path(root, &format!("{id}/devices/probe.json"))?;
    let mut heads = Vec::new();
    let directory = root.join(id).join("devices");
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(heads),
        Err(e) => return Err(e.to_string()),
    };
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        if !entry.file_type().map_err(|e| e.to_string())?.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let name = name
            .strip_prefix('.')
            .and_then(|v| v.strip_suffix(".icloud"))
            .unwrap_or(&name);
        let key = format!("{id}/devices/{name}");
        if keys::head_key(&key) || keys::extension_head(&key) {
            heads.push(key);
        }
    }
    heads.sort();
    heads.dedup();
    Ok(heads)
}

#[tauri::command]
pub async fn icloud_status() -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(|| match container() {
        Ok((_, scope)) => Status {
            available: true,
            scope: Some(scope),
            message: "iCloud 云盘可用".into(),
        },
        Err(message) => Status {
            available: false,
            scope: None,
            message,
        },
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn icloud_sync_list(
    #[allow(unused_variables)] app: tauri::AppHandle,
    scope: String,
    #[allow(unused_variables)] extension: Option<String>,
) -> Result<Vec<String>, String> {
    #[cfg(target_os = "ios")]
    {
        let expected = scope.clone();
        let root = tauri::async_runtime::spawn_blocking(move || root_for(&expected))
            .await
            .map_err(|e| e.to_string())??;
        let keys = tauri_plugin_motion_mobile::cloud_heads(app, root).await?;
        // 元数据查询期间也可能切换系统账户；返回前再次确认身份。
        tauri::async_runtime::spawn_blocking(move || root_for(&scope))
            .await
            .map_err(|e| e.to_string())??;
        Ok(keys.into_iter().filter(|key| keys::head_key(key)).collect())
    }
    #[cfg(not(target_os = "ios"))]
    tauri::async_runtime::spawn_blocking(move || {
        let root = root_for(&scope)?;
        match extension {
            None => list_heads(&root),
            Some(id) if keys::extension_path(&id) => device_heads(&root, &id),
            _ => Err("扩展标识无效".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn icloud_sync_get(scope: String, key: String) -> Result<Response, serde_json::Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = checked_path(&root_for(&scope)?, &key)?;
        if !path.try_exists().map_err(|e| e.to_string())? && !placeholder(&path).try_exists().map_err(|e| e.to_string())? {
            return Err("motion:icloud:object-missing".to_string());
        }
        coordinate(&path, false, |path| {
            let mut bytes = Vec::new();
            fs::File::open(path).map_err(|e| e.to_string())?.take((LIMIT + 1) as u64)
                .read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            validate_bytes(&key, &bytes)?;
            Ok(Response::new(bytes))
        })
    }).await.map_err(|e| e.to_string()).and_then(|result| result)
        .map_err(|message| serde_json::json!({ "objectMissing": message == "motion:icloud:object-missing", "message": message }))
}

#[tauri::command]
pub async fn icloud_sync_put(request: Request<'_>) -> Result<(), String> {
    let scope = request
        .headers()
        .get("x-motion-scope")
        .and_then(|v| v.to_str().ok())
        .ok_or("iCloud 同步账户无效")?
        .to_owned();
    let key = request
        .headers()
        .get("x-motion-key")
        .and_then(|v| v.to_str().ok())
        .ok_or("iCloud 同步对象无效")?;
    let key = percent_encoding::percent_decode_str(key)
        .decode_utf8()
        .map_err(|_| "iCloud 同步对象无效")?
        .into_owned();
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("iCloud 同步数据无效".into());
    };
    validate_bytes(&key, bytes)?;
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = checked_path(&root_for(&scope)?, &key)?;
        fs::create_dir_all(path.parent().ok_or("iCloud 同步路径无效")?)
            .map_err(|e| e.to_string())?;
        // 在系统协调窗口内刷新临时文件后再替换；返回成功只表示已交给系统，不代表云端已送达。
        coordinate(&path, true, |destination| {
            let mut pending =
                tempfile::NamedTempFile::new_in(destination.parent().ok_or("iCloud 同步路径无效")?)
                    .map_err(|e| e.to_string())?;
            use std::io::Write;
            pending.write_all(&bytes).map_err(|e| e.to_string())?;
            pending.as_file().sync_all().map_err(|e| e.to_string())?;
            pending.persist(destination).map_err(|e| e.to_string())?;
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(target_os = "macos")]
    #[test]
    fn native_availability_is_readable_and_account_scope_is_stable() {
        // 这里只读取可用状态，不创建文件，也不连接或同步用户资料库。
        // 未签名的测试程序通常无法访问容器，正确签名后才能访问。
        match container() {
            Ok((path, scope)) => {
                let (second_path, second_scope) = container().unwrap();
                assert_eq!((path, scope), (second_path, second_scope));
            }
            Err(message) => assert!(!message.is_empty()),
        }
    }
    #[test]
    fn rejects_traversal_and_checks_content_hashes() {
        let root = tempfile::tempdir().unwrap();
        for key in [
            "../escape",
            "space/devices/../../escape.json",
            "default/devices/a.json",
            "/absolute",
            "space/workspaces/invalid",
        ] {
            assert!(checked_path(root.path(), key).is_err(), "{key}");
        }
        let bytes = b"snapshot";
        let key = format!("space/workspaces/{:x}", Sha256::digest(bytes));
        assert!(validate_bytes(&key, bytes).is_ok());
        assert!(validate_bytes(&key, b"corrupted").is_err());
    }
    #[test]
    fn lists_download_placeholders_without_duplicate_heads() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir_all(root.path().join("space/devices")).unwrap();
        for name in ["a.json", ".a.json.icloud", ".b.json.icloud", "unrelated"] {
            fs::write(root.path().join("space/devices").join(name), b"{}").unwrap();
        }
        assert_eq!(
            list_heads(root.path()).unwrap(),
            vec!["space/devices/a.json", "space/devices/b.json"]
        );
    }
    #[cfg(unix)]
    #[test]
    fn refuses_symlinked_sync_directories() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), root.path().join("space")).unwrap();
        assert!(checked_path(root.path(), "space/devices/a.json").is_err());
        assert!(list_heads(root.path()).unwrap().is_empty());
    }
}
