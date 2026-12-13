//! 桌面系统专属能力，移动端不编译更新安装器。
pub(crate) mod links;
#[cfg(all(feature = "desktop-updater", not(feature = "macos-app-store")))]
pub(crate) mod update;
