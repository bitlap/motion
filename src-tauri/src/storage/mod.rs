//! 本地资料库、工作区与文件持久化。共享写锁保证移动和保存操作串行执行。
mod files;
pub(crate) mod local;
pub(crate) mod workspace;
mod workspace_store;

use std::sync::Mutex;
static SAVE_LOCK: Mutex<()> = Mutex::new(());
