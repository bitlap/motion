//! 桌面版本发现与签名更新安装。iOS 独立发布，不使用此安装器。
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{
    process::Command,
    time::{Duration, Instant},
};
use tauri::{async_runtime::Mutex, ipc::Channel, AppHandle, State};
use tauri_plugin_updater::UpdaterExt;

const LATEST_API: &str = "https://api.github.com/repos/bitlap/motion/releases/latest";
pub const RELEASE_PAGE: &str = "https://github.com/bitlap/motion/releases/latest";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateOffer {
    version: String,
    current_version: String,
    installable: bool,
}

impl Release {
    fn offer(
        self,
        current: &Version,
        can_install: bool,
    ) -> Result<Option<UpdateOffer>, semver::Error> {
        let latest = Version::parse(self.tag_name.strip_prefix('v').unwrap_or(&self.tag_name))?;
        Ok(
            (latest.pre.is_empty() && latest.cmp_precedence(current).is_gt()).then(|| {
                UpdateOffer {
                    version: latest.to_string(),
                    current_version: current.to_string(),
                    installable: can_install
                        && self.assets.iter().any(|asset| asset.name == "latest.json"),
                }
            }),
        )
    }
}

fn signing_configured(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|config| config.get("pubkey"))
        .and_then(|key| key.as_str())
        .is_some_and(|key| !key.trim().is_empty())
}

#[tauri::command]
pub async fn check_motion_update(app: AppHandle) -> Result<Option<UpdateOffer>, String> {
    let response = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .https_only(true)
        .user_agent("Motion")
        .build()
        .map_err(|error| error.to_string())?
        .get(LATEST_API)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let release = response
        .error_for_status()
        .map_err(|error| error.to_string())?
        .json::<Release>()
        .await
        .map_err(|error| error.to_string())?;
    let can_install =
        cfg!(any(target_os = "macos", target_os = "windows")) && signing_configured(&app);
    release
        .offer(&app.package_info().version, can_install)
        .map_err(|error| error.to_string())
}

#[derive(Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum UpdateProgress {
    Downloading { received: u64, total: Option<u64> },
    Installing,
}

#[derive(Default)]
pub struct UpdateState(Mutex<()>);

#[tauri::command]
pub async fn install_motion_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
    version: String,
    progress: Channel<UpdateProgress>,
) -> Result<(), String> {
    // 安装任务互斥，拒绝重复点击，避免并发下载和替换正在运行的应用。
    let _running = state
        .0
        .try_lock()
        .map_err(|_| "An update is already in progress")?;
    if !signing_configured(&app) {
        return Err("Update signing is not configured".into());
    }
    // 提示更新和安装之间发布内容可能变化，安装前重新获取并核对用户选定的版本。
    let mut update = app
        .updater_builder()
        .configure_client(|client| client.https_only(true))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| error.to_string())?
        .filter(|update| update.version == version)
        .ok_or("The available version has changed")?;

    if update.download_url.scheme() != "https" {
        return Err("The updater requires an HTTPS installer URL".into());
    }
    update.timeout = Some(Duration::from_secs(600));
    let mut received = 0;
    let mut last_report = None::<Instant>;
    // 下载与安装交给 Tauri 更新器验证签名；前面的版本与 HTTPS 检查不能替代签名验证。
    update
        .download_and_install(
            |chunk, total| {
                received += chunk as u64;
                if last_report.is_none_or(|time| time.elapsed() >= Duration::from_millis(120)) {
                    last_report = Some(Instant::now());
                    let _ = progress.send(UpdateProgress::Downloading { received, total });
                }
            },
            || {
                let _ = progress.send(UpdateProgress::Installing);
            },
        )
        .await
        .map_err(|error| error.to_string())?;
    #[cfg(not(target_os = "windows"))]
    app.request_restart();
    Ok(())
}

#[tauri::command]
pub fn open_motion_releases() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let program = "/usr/bin/open";
    #[cfg(target_os = "windows")]
    let program = "explorer.exe";
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let program = "xdg-open";
    Command::new(program)
        .arg(RELEASE_PAGE)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offers_only_newer_stable_releases_with_a_signed_update_manifest() {
        let current = Version::new(0, 1, 9);
        let release = |tag: &str, signed| Release {
            tag_name: tag.into(),
            assets: if signed {
                vec![Asset {
                    name: "latest.json".into(),
                }]
            } else {
                vec![]
            },
        };
        let offer = release("v0.1.10", true)
            .offer(&current, true)
            .unwrap()
            .unwrap();
        assert_eq!(offer.version, "0.1.10");
        assert!(offer.installable);
        assert!(
            !release("0.1.10", false)
                .offer(&current, true)
                .unwrap()
                .unwrap()
                .installable
        );
        assert!(
            !release("v0.1.10", true)
                .offer(&current, false)
                .unwrap()
                .unwrap()
                .installable
        );
        assert!(release("v0.1.9", true)
            .offer(&current, true)
            .unwrap()
            .is_none());
        assert!(release("v0.1.8", true)
            .offer(&current, true)
            .unwrap()
            .is_none());
        assert!(release("v0.1.10-rc.1", true)
            .offer(&current, true)
            .unwrap()
            .is_none());
        assert!(release("next", false).offer(&current, true).is_err());
    }
}
