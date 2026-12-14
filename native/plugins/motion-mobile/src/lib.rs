//! 移动端插件和 Android 分块传输。
#[cfg(any(target_os = "ios", target_os = "android"))]
mod mobile;
#[cfg(any(target_os = "ios", target_os = "android"))]
pub use mobile::*;

#[cfg(any(target_os = "android", test))]
pub mod transfer;
