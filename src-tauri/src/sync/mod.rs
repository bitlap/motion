//! 云同步适配。对象命名规则独立于具体服务商，iCloud 仅在 macOS 编译。
mod encoding;
#[cfg(target_os = "macos")]
pub(crate) mod icloud;
mod keys;
pub(crate) mod object_storage;
mod s3;
