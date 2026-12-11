//! 平台集成仅在对应目标上编译。
#[cfg(target_os = "macos")]
pub(crate) mod macos;
