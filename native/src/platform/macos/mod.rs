//! macOS 原生菜单、托盘与窗口控制。
pub(crate) mod chrome;
pub(crate) mod menu;

#[cfg(feature = "macos-app-store")]
pub(crate) mod sandbox;
