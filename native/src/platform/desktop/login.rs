//! 登录启动是本机偏好。仅在首次运行时应用默认值，以后以系统登录项为准。
use crate::shared::storage::{files, local};
use serde::Serialize;
use std::{path::Path, sync::Mutex};
use tauri::{AppHandle, Manager, WebviewWindow};

static LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Status {
    Enabled,
    Disabled,
    #[cfg(target_os = "macos")]
    Approval,
    Unavailable,
}

fn apply(
    config: &Path,
    current: Status,
    request: Option<bool>,
    default_on: bool,
    change: impl FnOnce(bool) -> Result<Status, String>,
) -> Result<Status, String> {
    // 先记录首次决策。即使用户在系统设置中移除登录项，后续启动也不会重新添加。
    let marker = config.join("login-item.initialized");
    let first = !marker.try_exists().map_err(|e| e.to_string())?;
    if first {
        files::save_document_durable(marker, "1".into())?;
    }
    let requested =
        request.or_else(|| (first && default_on && current == Status::Disabled).then_some(true));
    match requested {
        Some(true) if current != Status::Enabled => change(true),
        Some(false) if current != Status::Disabled => change(false),
        _ => Ok(current),
    }
}

#[cfg(target_os = "macos")]
fn system(app: &AppHandle, request: Option<bool>) -> Result<Status, String> {
    use objc2_service_management::{SMAppService, SMAppServiceStatus};
    let executable = std::env::current_exe().map_err(|e| e.to_string())?;
    // 不把临时挂载的 DMG、隔离转移路径或裸二进制注册为登录项。
    if !objc2::available!(macos = 13.0)
        || executable.starts_with("/Volumes")
        || executable.iter().any(|part| part == "AppTranslocation")
        || !executable
            .ancestors()
            .nth(3)
            .is_some_and(|bundle| bundle.extension().is_some_and(|ext| ext == "app"))
    {
        return Ok(Status::Unavailable);
    }
    objc2::rc::autoreleasepool(|_| {
        // 只操作调用进程自身的主应用，系统授权由 macOS 管理。
        let service = unsafe { SMAppService::mainAppService() };
        let status = || match unsafe { service.status() } {
            SMAppServiceStatus::Enabled => Status::Enabled,
            SMAppServiceStatus::NotRegistered => Status::Disabled,
            SMAppServiceStatus::RequiresApproval => Status::Approval,
            _ => Status::Unavailable,
        };
        let current = status();
        if current == Status::Unavailable {
            return Ok(current);
        }
        apply(
            &local::config_directory(app)?,
            current,
            request,
            !cfg!(feature = "macos-app-store"),
            |enable| {
                if current == Status::Approval && enable {
                    app.run_on_main_thread(|| unsafe {
                        SMAppService::openSystemSettingsLoginItems()
                    })
                    .map_err(|e| e.to_string())?;
                    return Ok(current);
                }
                let result = unsafe {
                    if enable {
                        service.registerAndReturnError()
                    } else {
                        service.unregisterAndReturnError()
                    }
                };
                let actual = status();
                if actual != Status::Approval {
                    result.map_err(|e| e.to_string())?;
                }
                Ok(actual)
            },
        )
    })
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn system(app: &AppHandle, request: Option<bool>) -> Result<Status, String> {
    let executable = std::env::current_exe().map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    let executable = app
        .env()
        .appimage
        .map(std::path::PathBuf::from)
        .unwrap_or(executable);
    let mut builder = auto_launch::AutoLaunchBuilder::new();
    builder
        .set_app_name("Motion")
        .set_app_path(executable.to_str().ok_or("path")?);
    #[cfg(target_os = "windows")]
    builder.set_windows_enable_mode(auto_launch::WindowsEnableMode::CurrentUser);
    let item = builder.build().map_err(|e| e.to_string())?;
    let status = || {
        item.is_enabled()
            .map(|enabled| {
                if enabled {
                    Status::Enabled
                } else {
                    Status::Disabled
                }
            })
            .map_err(|e| e.to_string())
    };
    apply(
        &local::config_directory(app)?,
        status()?,
        request,
        true,
        |enable| {
            if enable {
                item.enable()
            } else {
                item.disable()
            }
            .map_err(|e| e.to_string())?;
            status()
        },
    )
}

fn update(app: &AppHandle, request: Option<bool>) -> Result<Status, String> {
    if cfg!(debug_assertions) {
        return Ok(Status::Unavailable);
    }
    let _lock = LOCK.lock().map_err(|e| e.to_string())?;
    system(app, request)
}

pub(crate) fn initialize(app: AppHandle) {
    // 系统服务不可用时仍能正常打开资料库。
    tauri::async_runtime::spawn_blocking(move || {
        if update(&app, None).is_err() {
            eprintln!("Motion 无法初始化登录启动设置");
        }
    });
}

#[tauri::command]
pub(crate) async fn login_item(
    window: WebviewWindow,
    enabled: Option<bool>,
) -> Result<Status, String> {
    if window.label() != "main" {
        return Err("window".into());
    }
    tauri::async_runtime::spawn_blocking(move || update(window.app_handle(), enabled))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{apply, Status::*};

    #[test]
    fn enables_once_and_respects_app_and_system_changes() {
        let dir = tempfile::tempdir().unwrap();
        let set = |value| Ok(if value { Enabled } else { Disabled });
        assert_eq!(
            apply(dir.path(), Disabled, None, true, set).unwrap(),
            Enabled
        );
        assert_eq!(
            apply(dir.path(), Enabled, Some(false), true, set).unwrap(),
            Disabled
        );
        assert_eq!(
            apply(dir.path(), Disabled, None, true, set).unwrap(),
            Disabled
        );
        assert_eq!(
            apply(dir.path(), Disabled, Some(true), true, set).unwrap(),
            Enabled
        );
        assert_eq!(
            apply(dir.path(), Disabled, None, true, set).unwrap(),
            Disabled
        );
    }

    #[test]
    fn store_requires_consent_and_failed_registration_can_be_retried() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            apply(dir.path(), Disabled, None, false, |_| panic!()).unwrap(),
            Disabled
        );
        assert!(apply(dir.path(), Disabled, Some(true), false, |_| Err(
            "denied".into()
        ))
        .is_err());
        assert_eq!(
            apply(dir.path(), Disabled, Some(true), false, |_| Ok(Enabled)).unwrap(),
            Enabled
        );
    }
}
