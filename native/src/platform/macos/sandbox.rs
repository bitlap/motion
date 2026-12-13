//! 商店沙盒内持久保存用户选定目录的授权；资料库操作共用 SAVE_LOCK 串行化。
use crate::shared::storage::files::{load_document, save_document};
use objc2::{rc::Retained, runtime::Bool};
use objc2_foundation::{
    NSData, NSString, NSURLBookmarkCreationOptions, NSURLBookmarkResolutionOptions, NSURL,
};
use std::{
    collections::BTreeMap,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    sync::Mutex,
};

struct Scope(Retained<NSURL>);
impl Drop for Scope {
    fn drop(&mut self) {
        // 每个成功的 start 都由同一个拥有 URL 的守卫配对释放。
        unsafe { self.0.stopAccessingSecurityScopedResource() };
    }
}
static SCOPES: Mutex<BTreeMap<PathBuf, Scope>> = Mutex::new(BTreeMap::new());

fn bookmarks(config: &Path) -> Result<BTreeMap<PathBuf, Vec<u8>>, String> {
    load_document(config.join("directory-bookmarks.json"))?
        .map(|value| serde_json::from_str(&value).map_err(|error| error.to_string()))
        .transpose()
        .map(Option::unwrap_or_default)
}

fn persist(config: &Path, directory: &Path, url: &NSURL) -> Result<(), String> {
    let data = url
        .bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(
            NSURLBookmarkCreationOptions::WithSecurityScope,
            None,
            None,
        )
        .map_err(|_| "无法保存目录访问授权，请重新选择文件夹。")?;
    let mut saved = bookmarks(config)?;
    saved.insert(directory.to_path_buf(), data.to_vec());
    let file = config.join("directory-bookmarks.json");
    save_document(
        file.clone(),
        serde_json::to_string(&saved).map_err(|error| error.to_string())?,
    )?;
    std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o600))
        .map_err(|error| error.to_string())
}

pub(crate) fn remember(config: &Path, directory: &Path) -> Result<(), String> {
    let path = directory.to_str().ok_or("目录名称不是有效的 UTF-8。")?;
    let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(path), true);
    // NSOpenPanel 已授予当前进程访问权，在迁移并更改配置之前持久化书签。
    persist(config, directory, &url)?;
    SCOPES
        .lock()
        .map_err(|error| error.to_string())?
        .remove(directory);
    restore(config, directory).map(|_| ())
}

pub(crate) fn restore(config: &Path, directory: &Path) -> Result<PathBuf, String> {
    let mut scopes = SCOPES.lock().map_err(|error| error.to_string())?;
    if scopes.contains_key(directory) && directory.is_dir() {
        return Ok(directory.to_path_buf());
    }
    scopes.remove(directory);
    let saved = bookmarks(config)?;
    let bytes = saved
        .get(directory)
        .ok_or("目录访问授权缺失，请通过系统面板重新选择资料目录。")?;
    let mut stale = Bool::NO;
    // 书签来自本机配置；is_stale 指向调用期间有效的栈变量。禁止弹出隐式授权 UI。
    let url = unsafe {
        NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(
            &NSData::with_bytes(bytes),
            NSURLBookmarkResolutionOptions::WithSecurityScope
                | NSURLBookmarkResolutionOptions::WithoutUI,
            None,
            &mut stale,
        )
    }
    .map_err(|_| "资料目录授权已失效，请重新选择文件夹。")?;
    let resolved = url
        .path()
        .map(|value| PathBuf::from(value.to_string()))
        .filter(|value| value.is_absolute())
        .ok_or("目录书签未解析为有效路径。")?;
    // NSURL 在 objc2 中声明为 Send + Sync，守卫可在串行后台操作间安全持有。
    if !unsafe { url.startAccessingSecurityScopedResource() } {
        return Err("无法访问资料目录，请检查文件夹权限。".into());
    }
    let scope = Scope(url);
    if stale.as_bool() || resolved != directory {
        persist(config, &resolved, &scope.0)?;
    }
    scopes.insert(resolved.clone(), scope);
    Ok(resolved)
}

pub(crate) fn release() {
    SCOPES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clear();
}
