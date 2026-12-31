//! macOS 原生菜单、托盘与窗口控制。
pub(crate) mod calendar;
pub(crate) mod chrome;
pub(crate) mod menu;
pub(crate) mod shared_profile;

#[cfg(feature = "macos-app-store")]
pub(crate) mod sandbox;

pub(crate) mod clipboard;
mod panel;
pub(crate) mod pdf_search;

pub(crate) mod notifications;
