//! 本地文档读取与临时文件替换，供资料库和工作区共用。
use std::{fs, io, io::Write, path::PathBuf};

// 迁移日志和资料目录指向必须先持久保存，再清理旧目录；普通文档保存仍使用原有轻量路径。
pub(super) fn save_document_durable(destination: PathBuf, contents: String) -> Result<(), String> {
    let directory = destination.parent().ok_or("配置目录无效")?;
    super::library_copy::create_directory(directory).map_err(|error| error.to_string())?;
    let mut pending =
        tempfile::NamedTempFile::new_in(directory).map_err(|error| error.to_string())?;
    pending
        .write_all(contents.as_bytes())
        .map_err(|error| error.to_string())?;
    pending
        .as_file()
        .sync_all()
        .map_err(|error| error.to_string())?;
    pending
        .persist(&destination)
        .map_err(|error| error.to_string())?;
    super::library_copy::sync_directory(directory).map_err(|error| error.to_string())
}

pub(crate) fn load_document(path: PathBuf) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(contents) => Ok(Some(contents)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

pub(crate) fn save_document(destination: PathBuf, contents: String) -> Result<(), String> {
    save_file(destination, contents.as_bytes())
}

pub(super) fn save_file(destination: PathBuf, contents: &[u8]) -> Result<(), String> {
    let directory = destination
        .parent()
        .ok_or_else(|| "Workspace path has no parent".to_owned())?;
    // 临时文件与目标位于同一目录，写完后再替换，避免读取到半份 JSON 或附件。
    // 调用方使用 SAVE_LOCK 串行化写入；这里没有 fsync，不承诺断电后的持久性。
    let pending = destination.with_extension(format!("{}.pending", std::process::id()));
    fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    fs::write(&pending, contents).map_err(|error| error.to_string())?;
    fs::rename(pending, destination).map_err(|error| error.to_string())
}
