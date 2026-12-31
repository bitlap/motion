//! 扩展只从设备配置目录派生路径。这里不使用资料库、附件接口或云同步对象。
use super::{
    files::{load_document, save_document_durable},
    library_copy::exists,
    local,
};
use serde_json::Value;
use std::{
    fs, io,
    os::unix::fs::DirBuilderExt,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager, WebviewWindow};

pub(super) static LOCK: Mutex<()> = Mutex::new(());

fn private_directory(path: &Path) -> io::Result<()> {
    if !exists(path)? {
        fs::DirBuilder::new().mode(0o700).create(path)?;
    }
    if !fs::symlink_metadata(path)?.is_dir() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(())
}

// 目录指向独立于工作空间和插件配置。仅默认位置可首次创建，外接盘掉线时禁止回退到空目录。
const LOCATION: &str = "extension-location.json";
const UNAVAILABLE: &str = "扩展数据目录不可用，请检查磁盘和目录权限";
const OVERLAP: &str = "请选择与文稿、配置和当前扩展目录分开的文件夹";

fn selected_base(config: &Path) -> Result<Option<PathBuf>, String> {
    let Some(text) = load_document(config.join(LOCATION))? else {
        return Ok(None);
    };
    let path: PathBuf = serde_json::from_str(&text).map_err(|_| UNAVAILABLE)?;
    if !path.is_absolute() {
        return Err(UNAVAILABLE.into());
    }
    Ok(Some(path))
}

pub(super) fn active_root(config: &Path) -> Result<PathBuf, String> {
    let Some(base) = selected_base(config)? else {
        let dir = config.join("extensions");
        private_directory(&dir).map_err(|_| UNAVAILABLE)?;
        return Ok(dir);
    };
    #[cfg(feature = "macos-app-store")]
    let base = crate::platform::macos::sandbox::restore(config, &base)?;
    let root = base.join("extensions");
    if !fs::symlink_metadata(&root).is_ok_and(|meta| meta.is_dir()) {
        return Err(UNAVAILABLE.into());
    }
    Ok(root)
}

fn disjoint(first: &Path, second: &Path) -> bool {
    !first.starts_with(second) && !second.starts_with(first)
}

pub(super) fn check_library_destination(config: &Path, destination: &Path) -> Result<(), String> {
    let _lock = LOCK.lock().map_err(|_| "directory")?;
    if selected_base(config)?.is_some() && !disjoint(&active_root(config)?, destination) {
        return Err(OVERLAP.into());
    }
    Ok(())
}

fn relocate(config: &Path, library: &Path, selected: &Path) -> Result<(), String> {
    let resolve = |path: &Path| fs::canonicalize(path).map_err(|_| UNAVAILABLE);
    if !selected.is_absolute() || !selected.is_dir() {
        return Err(UNAVAILABLE.into());
    }
    let base = resolve(selected)?;
    let source = resolve(&active_root(config)?)?;
    let target = base.join("extensions");
    if target == source || base == source {
        return Ok(());
    }
    if !disjoint(&source, &target)
        || !disjoint(&resolve(library)?, &target)
        || !disjoint(&resolve(config)?, &target)
    {
        return Err(OVERLAP.into());
    }
    if exists(&target).map_err(|_| UNAVAILABLE)? {
        return Err("目标目录已有 extensions，请选择其他文件夹".into());
    }
    #[cfg(feature = "macos-app-store")]
    crate::platform::macos::sandbox::remember(config, &base)?;
    super::library_copy::copy_extensions(&source, &base)?;
    write(&config.join(LOCATION), &serde_json::json!(base))
}

#[tauri::command]
pub(crate) async fn change_extension_directory(
    window: WebviewWindow,
    directory: PathBuf,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("window".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        // 与资料目录切换串行，避免双方校验通过后出现互相嵌套。
        let _save = super::SAVE_LOCK.lock().map_err(|_| "directory")?;
        let config = local::config_directory(app)?;
        let library = local::library(app)?;
        crate::platform::macos::clipboard::with_closed_database(app, || {
            let _lock = LOCK.lock().map_err(|_| "directory")?;
            relocate(&config, &library, &directory)
        })
    })
    .await
    .map_err(|_| "directory")?
}

fn prepare(config: &Path, plugin: &str) -> Result<PathBuf, String> {
    let dir = active_root(config)?.join(plugin);
    private_directory(&dir).map_err(|_| UNAVAILABLE)?;
    if plugin == "calendar" {
        private_directory(&dir.join("holidays")).map_err(|_| UNAVAILABLE)?;
    }
    Ok(dir)
}

fn directory(app: &AppHandle, plugin: &str) -> Result<PathBuf, String> {
    prepare(&local::config_directory(app)?, plugin)
}

pub(crate) fn clipboard_directory(app: &AppHandle) -> Result<PathBuf, String> {
    let _lock = LOCK.lock().map_err(|_| "directory")?;
    directory(app, "clipboard")
}

fn write(path: &Path, data: &Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(data).map_err(|_| "json")?;
    save_document_durable(path.to_owned(), text)
}

fn read_settings(path: &Path) -> Result<Option<Value>, String> {
    let Some(text) = load_document(path.to_owned())? else {
        return Ok(None);
    };
    let value: Value = serde_json::from_str(&text).map_err(|_| "json")?;
    if !value["enabled"].is_boolean() {
        return Err("settings".into());
    }
    Ok(Some(value))
}

#[tauri::command]
pub(crate) async fn extension_settings(
    window: WebviewWindow,
    plugin: String,
) -> Result<Option<Value>, String> {
    if !matches!(
        (window.label(), plugin.as_str()),
        ("main", "calendar" | "clipboard") | ("motion-clipboard", "clipboard")
    ) {
        return Err("window".into());
    }
    let _lock = LOCK.lock().map_err(|_| "directory")?;
    let config = local::config_directory(window.app_handle())?;
    // 预留本机缓存和日志目录，不把系统 WebKit 缓存或剪贴板内容写入日志。
    for name in ["cache", "logs"] {
        let _ = private_directory(&config.join(name));
    }
    let path = prepare(&config, &plugin)?.join("settings.json");
    read_settings(&path)
}

#[tauri::command]
// 快捷键的注册和回滚都在主线程执行，避免持有目录锁等待主线程。
pub(crate) fn save_calendar_settings(window: WebviewWindow, settings: Value) -> Result<(), String> {
    if window.label() != "main" || !settings["enabled"].is_boolean() {
        return Err("settings".into());
    }
    let app = window.app_handle();
    let _lock = LOCK.lock().map_err(|_| "directory")?;
    let path = directory(app, "calendar")?.join("settings.json");
    let old = read_settings(&path)?.unwrap_or_default();
    let apply = |v: &Value| {
        crate::platform::macos::calendar::set_shortcut(
            app,
            v["enabled"] == true,
            v["shortcut"].as_str().unwrap_or(""),
        )
    };
    apply(&settings)?;
    if let Err(error) = write(&path, &settings) {
        let _ = apply(&old);
        return Err(error);
    }
    Ok(())
}

// 锁内校验同步开始时的快照，避免等待网络时覆盖用户刚刚修改的偏好。
#[tauri::command]
pub(crate) fn merge_extension_settings(
    window: WebviewWindow,
    plugin: String,
    expected: Option<Value>,
    patch: Value,
) -> Result<(), String> {
    if window.label() != "main" || !matches!(plugin.as_str(), "calendar" | "clipboard") {
        return Err("window".into());
    }
    let _lock = LOCK.lock().map_err(|_| "directory")?;
    let path = directory(window.app_handle(), &plugin)?.join("settings.json");
    let current = read_settings(&path)?;
    if current != expected {
        return Err("changed".into());
    }
    let mut next = current.unwrap_or_else(|| {
        if plugin == "calendar" {
            serde_json::json!({"enabled":false})
        } else {
            serde_json::json!({"enabled":false,"days":365,"protect":true,"shortcut":""})
        }
    });
    if plugin == "clipboard" {
        if !patch["boards"].is_array() {
            return Err("boards".into());
        }
        next["boards"] = patch["boards"].clone();
    } else {
        for (key, value) in patch.as_object().ok_or("calendar")? {
            // 只接收旧协议中的共享偏好，远端数据不能启用本机通知或注册快捷键。
            if matches!(
                key.as_str(),
                "showDate"
                    | "showWeekday"
                    | "showSeconds"
                    | "twelveHour"
                    | "mondayFirst"
                    | "showLunar"
                    | "showWeeks"
                    | "showHolidays"
                    | "showSolarTerms"
                    | "holidayRegion"
            ) {
                next[key] = value.clone();
            }
        }
    }
    write(&path, &next)
}

pub(crate) fn save_clipboard_settings(app: &AppHandle, settings: Value) -> Result<(), String> {
    let _lock = LOCK.lock().map_err(|_| "directory")?;
    write(
        &directory(app, "clipboard")?.join("settings.json"),
        &settings,
    )
}

// 文件名只由已校验的地区和年份生成。两个窗口同时更新时，重试日期不能覆盖已有公告。
#[tauri::command]
pub(crate) async fn holiday_cache(
    window: WebviewWindow,
    region: String,
    year: u16,
    data: Option<Value>,
    attempt: Option<String>,
) -> Result<Value, String> {
    if !matches!(window.label(), "main" | "motion-calendar")
        || !matches!(region.as_str(), "CN" | "GB")
        || !(2022..=2100).contains(&year)
    {
        return Err("holiday".into());
    }
    let _lock = LOCK.lock().map_err(|_| "directory")?;
    let path =
        directory(window.app_handle(), "calendar")?.join(format!("holidays/{region}-{year}.json"));
    update_cache(&path, data, attempt)
}

fn update_cache(
    path: &Path,
    data: Option<Value>,
    attempt: Option<String>,
) -> Result<Value, String> {
    let mut entry = load_document(path.to_owned())?
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}));
    let before = entry.clone();
    if let Some(data) = data {
        entry["data"] = data;
    }
    if let Some(day) = attempt {
        entry["attempt"] = Value::String(day);
    }
    if entry != before {
        write(path, &entry)?;
    }
    Ok(entry)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    #[cfg(not(feature = "macos-app-store"))]
    fn manual_move_preserves_history_and_refuses_conflicting_or_missing_targets() {
        let tmp = tempfile::tempdir().unwrap();
        let config = tmp.path().join("config");
        let library = tmp.path().join("library");
        let base = tmp.path().join("selected");
        for path in [&config, &library, &base] {
            fs::create_dir(path).unwrap();
        }
        let original = prepare(&config, "clipboard").unwrap();
        fs::write(original.join("history.sqlite3"), b"history").unwrap();
        let calendar = prepare(&config, "calendar").unwrap();
        fs::write(calendar.join("settings.json"), b"settings").unwrap();
        assert!(relocate(&config, &library, &library).is_err());
        assert!(relocate(&config, &library, &original).is_err());
        let target = base.join("extensions");
        fs::create_dir(&target).unwrap();
        assert!(relocate(&config, &library, &base).is_err());
        assert!(!config.join(LOCATION).exists());
        fs::remove_dir(&target).unwrap();
        std::os::unix::fs::symlink(&library, original.join("external")).unwrap();
        assert!(relocate(&config, &library, &base).is_err());
        assert!(!target.exists() && !config.join(LOCATION).exists());
        fs::remove_file(original.join("external")).unwrap();
        relocate(&config, &library, &base).unwrap();
        assert_eq!(
            active_root(&config).unwrap(),
            fs::canonicalize(&target).unwrap()
        );
        assert!(
            check_library_destination(&config, &active_root(&config).unwrap().join("library"))
                .is_err()
        );
        assert_eq!(
            fs::read(prepare(&config, "calendar").unwrap().join("settings.json")).unwrap(),
            b"settings"
        );
        assert_eq!(
            fs::read(target.join("clipboard/history.sqlite3")).unwrap(),
            b"history"
        );
        assert!(original.join("history.sqlite3").exists());
        fs::rename(&target, base.join("offline")).unwrap();
        assert!(prepare(&config, "clipboard").is_err());
        assert!(!target.exists());
    }

    #[test]
    fn clipboard_uses_only_its_extension_directory() {
        let tmp = tempfile::tempdir().unwrap();
        let old = tmp.path().join("clipboard");
        fs::create_dir(&old).unwrap();
        fs::write(old.join("history.sqlite3"), "old").unwrap();
        let dir = prepare(tmp.path(), "clipboard").unwrap();
        assert_eq!(dir, tmp.path().join("extensions/clipboard"));
        assert!(!dir.join("history.sqlite3").exists());
        fs::write(dir.join("history.sqlite3"), "new").unwrap();
        assert_eq!(prepare(tmp.path(), "clipboard").unwrap(), dir);
        assert_eq!(fs::read(old.join("history.sqlite3")).unwrap(), b"old");
        assert_eq!(fs::read(dir.join("history.sqlite3")).unwrap(), b"new");
    }

    #[test]
    fn settings_read_is_non_destructive_and_attempts_preserve_holidays() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = prepare(tmp.path(), "calendar").unwrap();
        let path = dir.join("settings.json");
        assert_eq!(read_settings(&path).unwrap(), None);
        assert!(!path.exists());
        let saved = json!({"enabled":true,"holidayRegion":"GB"});
        write(&path, &saved).unwrap();
        assert_eq!(read_settings(&path).unwrap(), Some(saved));
        fs::write(&path, "{").unwrap();
        assert!(read_settings(&path).is_err());
        assert_eq!(fs::read(path).unwrap(), b"{");
        let cache = dir.join("holidays/GB-2029.json");
        update_cache(&cache, Some(json!("new")), None).unwrap();
        let entry = update_cache(&cache, None, Some("2029-01-01".into())).unwrap();
        assert_eq!(entry, json!({"data":"new", "attempt":"2029-01-01"}));
    }
}
