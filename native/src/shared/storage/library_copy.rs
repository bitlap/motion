//! 资料库副本校验与原子落盘；不跟随链接，不遗漏资料库内的未知文件。
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read},
    path::Path,
};

pub(super) const LIBRARY: &str = "library";
const LEGACY_ITEMS: [&str; 4] = ["workspace.json", "spaces.json", "spaces", "assets"];

pub(super) fn exists(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

pub(super) fn sync_directory(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

pub(super) fn create_directory(path: &Path) -> io::Result<()> {
    let mut created = Vec::new();
    let mut current = path;
    while !exists(current)? {
        created.push(current.to_owned());
        current = current
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
    }
    fs::create_dir_all(path)?;
    if created.is_empty() {
        created.push(path.to_owned());
    }
    // 不只刷新最内层目录：新建父目录的目录项也必须先持久化，才能清理另一处原库。
    for directory in created.into_iter().rev() {
        sync_directory(&directory)?;
        sync_directory(
            directory
                .parent()
                .filter(|p| !p.as_os_str().is_empty())
                .unwrap_or(Path::new(".")),
        )?;
    }
    Ok(())
}

fn unsupported() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "资料库包含不支持的文件类型")
}

pub(super) fn check_copy_target(source: &Path, base: &Path) -> io::Result<()> {
    // “文稿”或应用目录可能通过系统别名/链接映射到其他位置，不能只比较字符串前缀。
    if fs::canonicalize(base)?.starts_with(fs::canonicalize(source)?) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "资料库迁移目标不能位于原资料库内部。",
        ));
    }
    Ok(())
}

fn visit_hash(root: &Path, path: &Path, hash: &mut Sha256) -> io::Result<()> {
    // 旧版 iCloud Drive 的占位文件不包含正文，不能当作完整资料迁走并清理原库。
    if path
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with('.') && name.ends_with(".icloud"))
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "旧资料库仍有云端占位文件，请先下载完整资料后重试。",
        ));
    }
    let metadata = fs::symlink_metadata(path)?;
    let relative = path
        .strip_prefix(root)
        .unwrap()
        .as_os_str()
        .as_encoded_bytes();
    hash.update((relative.len() as u64).to_le_bytes());
    hash.update(relative);
    if metadata.is_dir() {
        hash.update(b"directory");
        let mut entries = fs::read_dir(path)?.collect::<io::Result<Vec<_>>>()?;
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            visit_hash(root, &entry.path(), hash)?;
        }
    } else if metadata.is_file() {
        hash.update(b"file");
        hash.update(metadata.len().to_le_bytes());
        let mut file = File::open(path)?;
        let mut buffer = vec![0; 64 * 1024];
        loop {
            let count = file.read(&mut buffer)?;
            if count == 0 {
                break;
            }
            hash.update(&buffer[..count]);
        }
    } else {
        return Err(unsupported());
    }
    Ok(())
}

pub(super) fn fingerprint(root: &Path) -> io::Result<String> {
    let mut hash = Sha256::new();
    visit_hash(root, root, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}

// 清理可能在任意文件后中断；剩余树只要是已验证备份的未改动子集，就可安全续接。
// 新增文件或内容变化会停止清理，不把外部改动当成上次删除的残留。
pub(super) fn verify_remaining(source: &Path, backup: &Path) -> io::Result<()> {
    let current = fs::symlink_metadata(source)?;
    let saved = fs::symlink_metadata(backup)?;
    if current.is_dir() && saved.is_dir() {
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            verify_remaining(&entry.path(), &backup.join(entry.file_name()))?;
        }
        Ok(())
    } else if current.is_file() && saved.is_file() && fingerprint(source)? == fingerprint(backup)? {
        Ok(())
    } else {
        Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "迁移期间资料发生变化，请保留现有资料并核对两个目录。",
        ))
    }
}

fn copy_tree(source: &Path, destination: &Path) -> io::Result<()> {
    let kind = fs::symlink_metadata(source)?.file_type();
    if kind.is_dir() {
        fs::create_dir(destination)?;
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            copy_tree(&entry.path(), &destination.join(entry.file_name()))?;
        }
        sync_directory(destination)?;
    } else if kind.is_file() {
        let mut input = File::open(source)?;
        // Windows 刷新文件要求可写句柄；沿用创建副本时的句柄，避免只读 reopen 后 Access Denied。
        let mut output = File::create_new(destination)?;
        io::copy(&mut input, &mut output)?;
        output.sync_all()?;
    } else {
        return Err(unsupported());
    }
    Ok(())
}

// 完整库复制包含所有条目；早期平铺目录只导入约定资料，避免复制配置或递归进入新库。
fn copy(source: &Path, base: &Path, name: &str, legacy: bool) -> Result<(), String> {
    let error = |error: io::Error| error.to_string();
    if exists(&base.join(name)).map_err(error)? {
        return Err(format!("目标目录已有 {name}，请选择其他文件夹"));
    }
    if legacy {
        for item in LEGACY_ITEMS {
            let path = source.join(item);
            if exists(&path).map_err(error)? {
                check_copy_target(&path, base).map_err(error)?;
            }
        }
    } else {
        check_copy_target(source, base).map_err(error)?;
    }
    let stage = tempfile::Builder::new()
        .prefix(".motion-library-")
        .tempdir_in(base)
        .map_err(error)?;
    #[cfg(unix)]
    if name == "extensions" {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(stage.path(), fs::Permissions::from_mode(0o700)).map_err(error)?;
    }
    if legacy {
        for item in LEGACY_ITEMS {
            let path = source.join(item);
            if exists(&path).map_err(error)? {
                let before = fingerprint(&path).map_err(error)?;
                let target = stage.path().join(item);
                copy_tree(&path, &target).map_err(error)?;
                if before != fingerprint(&target).map_err(error)?
                    || before != fingerprint(&path).map_err(error)?
                {
                    return Err("迁移期间资料发生变化，请保留现有资料并核对两个目录。".into());
                }
            }
        }
    } else {
        let before = fingerprint(source).map_err(error)?;
        for entry in fs::read_dir(source).map_err(error)? {
            let entry = entry.map_err(error)?;
            copy_tree(&entry.path(), &stage.path().join(entry.file_name())).map_err(error)?;
        }
        if before != fingerprint(stage.path()).map_err(error)?
            || before != fingerprint(source).map_err(error)?
        {
            return Err("迁移期间资料发生变化，请保留现有资料并核对两个目录。".into());
        }
    }
    sync_directory(stage.path()).map_err(error)?;
    if exists(&base.join(name)).map_err(error)? {
        return Err(format!("目标目录已有 {name}，请选择其他文件夹"));
    }
    fs::rename(stage.path(), base.join(name)).map_err(error)?;
    sync_directory(base).map_err(error)
}

#[cfg(target_os = "macos")]
pub(super) fn copy_extensions(source: &Path, base: &Path) -> Result<(), String> {
    copy(source, base, "extensions", false)
}

pub(super) fn copy_library(source: &Path, base: &Path) -> Result<(), String> {
    copy(source, base, LIBRARY, false)
}

pub(super) fn import_legacy_library(source: &Path, base: &Path) -> Result<(), String> {
    copy(source, base, LIBRARY, true)
}
