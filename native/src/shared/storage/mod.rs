//! 本地资料库、工作区与文件持久化。共享写锁保证移动和保存操作串行执行。
#[cfg(target_os = "macos")]
pub(crate) mod extensions;
pub(crate) mod files;
mod library_copy;
mod library_migration;
pub(crate) mod local;
pub(crate) mod remote_image;
#[cfg(desktop)]
pub(crate) mod space_files;
pub(crate) mod usage;
pub(crate) mod workspace;
mod workspace_store;

use std::sync::Mutex;
// 这是进程内业务写锁；跨进程排他由 local 模块持有的配置文件锁负责。
static SAVE_LOCK: Mutex<()> = Mutex::new(());
