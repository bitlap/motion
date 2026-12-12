//! 平台集成仅在对应目标上编译。
#[cfg(target_os = "macos")]
pub(crate) mod macos;

#[cfg(desktop)]
pub(crate) mod desktop;
#[cfg(target_os = "ios")]
mod ios;

#[cfg(any(target_os = "macos", target_os = "ios"))]
pub(crate) mod apple;
