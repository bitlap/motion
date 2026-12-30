//! 桌面系统专属能力，移动端不编译更新安装器。
pub(crate) mod links;
pub(crate) mod login;
#[cfg(target_os = "windows")]
pub(crate) mod pdf;
#[cfg(all(feature = "desktop-updater", not(feature = "macos-app-store")))]
pub(crate) mod update;
#[cfg(all(
    any(target_os = "macos", target_os = "windows"),
    not(feature = "macos-app-store")
))]
pub(crate) mod web;
