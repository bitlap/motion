//! 平台共用同步协议与对象校验；Apple 系统调用由 platform/apple 管理。
mod encoding;
pub(crate) mod keys;
pub(crate) mod object_storage;
mod s3;
