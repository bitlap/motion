//! 本机资料库配置、进程锁与目录迁移；移动端路径始终由系统沙盒解析。
use super::{
    files::{load_document, save_document, save_file},
    workspace_store::recover_workspace_move,
    SAVE_LOCK,
};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Manager,
};

#[cfg(all(desktop, not(feature = "macos-app-store")))]
use std::process::Command;

const LIBRARY: &str = "library";
const LIBRARY_ITEMS: [&str; 4] = ["workspace.json", "spaces.json", "spaces", "assets"];
static PROFILE_LOCK: Mutex<Option<File>> = Mutex::new(None);

pub(crate) fn release_profile_lock() {
    #[cfg(all(target_os = "macos", feature = "macos-app-store"))]
    crate::platform::macos::sandbox::release();
    // Tauri 可能在当前进程退出前启动替代进程，因此需先释放配置锁。
    PROFILE_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take();
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    System,
    Light,
    Dark,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageSettings {
    data_directory: PathBuf,
    theme: Theme,
}

struct StoragePaths {
    settings_file: PathBuf,
    default_directory: PathBuf,
    legacy_library: PathBuf,
}

fn error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn paths(app: &AppHandle) -> Result<StoragePaths, String> {
    let resolver = app.path();
    #[cfg(any(mobile, feature = "macos-app-store"))]
    let (config, documents, legacy_library) = {
        // Apple 沙盒路径由系统解析，商店渠道不扫描主目录中的 DMG 配置。
        let data = resolver.app_data_dir().map_err(error)?;
        (data.join("config"), data.clone(), data)
    };
    #[cfg(all(desktop, not(feature = "macos-app-store")))]
    let (config, documents, legacy_library) = {
        let profile = if cfg!(debug_assertions) {
            std::env::var_os("MOTION_DEV_PROFILE_DIR").filter(|path| !path.is_empty())
        } else {
            None
        };
        if let Some(profile) = profile {
            let home = std::path::absolute(profile).map_err(error)?;
            (
                home.join(".motion"),
                home.join("Documents"),
                home.join("legacy-library"),
            )
        } else {
            let home = resolver.home_dir().map_err(error)?;
            let documents = resolver.document_dir();
            #[cfg(target_os = "linux")]
            let documents = documents.or_else(|_| Ok::<_, tauri::Error>(home.join("Documents")));
            (
                home.join(".motion"),
                documents.map_err(error)?,
                resolver.app_data_dir().map_err(error)?,
            )
        }
    };
    // 配置文件锁由本进程持续持有（重启前显式释放），阻止另一进程同时使用同一配置。
    let mut lock = PROFILE_LOCK.lock().map_err(error)?;
    if lock.is_none() {
        fs::create_dir_all(&config).map_err(error)?;
        let file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(config.join("motion.lock"))
            .map_err(error)?;
        file.try_lock()
            .map_err(|_| "无法锁定配置目录，请关闭其他 Motion 窗口后重试")?;
        *lock = Some(file);
    }
    Ok(StoragePaths {
        settings_file: config.join("settings.json"),
        default_directory: documents.join("motion"),
        legacy_library,
    })
}

fn exists(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

fn copy_tree(source: &Path, destination: &Path) -> io::Result<()> {
    // 不跟随符号链接或特殊文件，避免迁移时越过资料库边界。
    let kind = fs::symlink_metadata(source)?.file_type();
    if kind.is_dir() {
        fs::create_dir(destination)?;
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            copy_tree(&entry.path(), &destination.join(entry.file_name()))?;
        }
    } else if kind.is_file() {
        fs::copy(source, destination)?;
    } else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "资料库包含不支持的文件类型",
        ));
    }
    Ok(())
}

fn copy_library(source: &Path, base: &Path) -> Result<(), String> {
    let stage = tempfile::Builder::new()
        .prefix(".motion-library-")
        .tempdir_in(base)
        .map_err(error)?;
    for item in LIBRARY_ITEMS {
        let path = source.join(item);
        if exists(&path).map_err(error)? {
            copy_tree(&path, &stage.path().join(item)).map_err(error)?;
        }
    }
    // 在目标文件系统内一次重命名完整副本，避免提前暴露尚未复制完的资料库。
    fs::rename(stage.path(), base.join(LIBRARY)).map_err(error)
}

impl StoragePaths {
    fn save(&self, settings: &StorageSettings) -> Result<(), String> {
        save_document(
            self.settings_file.clone(),
            serde_json::to_string_pretty(settings).map_err(error)?,
        )
    }

    fn load(&self, initial_theme: Theme) -> Result<StorageSettings, String> {
        if let Some(contents) = load_document(self.settings_file.clone())? {
            let settings: StorageSettings = serde_json::from_str(&contents).map_err(error)?;
            #[cfg(mobile)]
            let settings = StorageSettings {
                data_directory: self.default_directory.clone(),
                ..settings
            };
            #[cfg(all(target_os = "macos", feature = "macos-app-store"))]
            let settings = if settings.data_directory != self.default_directory {
                let resolved = crate::platform::macos::sandbox::restore(
                    self.settings_file.parent().unwrap(),
                    &settings.data_directory,
                )?;
                let changed = resolved != settings.data_directory;
                let settings = StorageSettings {
                    data_directory: resolved,
                    ..settings
                };
                // 目录移动后跟随系统书签；确认资料库存在后才更新配置，不创建空目录。
                settings.library()?;
                if changed {
                    self.save(&settings)?;
                }
                settings
            } else {
                settings
            };
            settings.library()?;
            return Ok(settings);
        }

        fs::create_dir_all(&self.default_directory).map_err(error)?;
        let library = self.default_directory.join(LIBRARY);
        if !exists(&library).map_err(error)? {
            let source = if exists(&self.default_directory.join("workspace.json")).map_err(error)? {
                &self.default_directory
            } else {
                &self.legacy_library
            };
            recover_workspace_move(source)?;
            copy_library(source, &self.default_directory)?;
        }
        let settings = StorageSettings {
            data_directory: self.default_directory.clone(),
            theme: initial_theme,
        };
        settings.library()?;
        self.save(&settings)?;
        Ok(settings)
    }

    #[cfg(any(desktop, test))]
    fn relocate(
        &self,
        directory: PathBuf,
        mut settings: StorageSettings,
    ) -> Result<StorageSettings, String> {
        if !directory.is_absolute() {
            return Err("请选择有效的本机目录".into());
        }
        let source = settings.library()?;
        let base = fs::canonicalize(&directory).map_err(error)?;
        if !base.is_dir() {
            return Err("请选择一个文件夹".into());
        }
        let destination = base.join(LIBRARY);
        let source_path = fs::canonicalize(&source).map_err(error)?;
        if destination == source_path {
            return Ok(settings);
        }
        let config = fs::canonicalize(self.settings_file.parent().unwrap()).map_err(error)?;
        // 排除互相嵌套及配置目录，既避免递归复制，也避免迁移覆盖自身配置。
        if destination.starts_with(&source_path)
            || source_path.starts_with(&destination)
            || base.starts_with(&config)
            || config.starts_with(&destination)
        {
            return Err("请选择与当前资料库和配置目录分开的文件夹".into());
        }
        if exists(&destination).map_err(error)? {
            return Err("目标目录已有 library，请选择其他文件夹".into());
        }
        recover_workspace_move(&source)?;
        #[cfg(all(target_os = "macos", feature = "macos-app-store"))]
        crate::platform::macos::sandbox::remember(self.settings_file.parent().unwrap(), &base)?;
        copy_library(&source, &base)?;
        // 完整副本可用后才切换配置；复制失败不会改变当前资料库指向，原目录保留。
        #[cfg(feature = "macos-app-store")]
        let directory = base;
        settings.data_directory = directory;
        self.save(&settings)?;
        Ok(settings)
    }
}

impl StorageSettings {
    fn library(&self) -> Result<PathBuf, String> {
        let library = self.data_directory.join(LIBRARY);
        if !self.data_directory.is_absolute()
            || !fs::symlink_metadata(&library).is_ok_and(|metadata| metadata.is_dir())
        {
            return Err(format!("资料目录不可用，请检查 {}", library.display()));
        }
        Ok(library)
    }
}

pub fn library(app: &AppHandle) -> Result<PathBuf, String> {
    paths(app)?.load(Theme::System)?.library()
}

#[tauri::command]
pub async fn load_storage_settings(
    app: AppHandle,
    initial_theme: Theme,
) -> Result<StorageSettings, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SAVE_LOCK.lock().map_err(error)?;
        paths(&app)?.load(initial_theme)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub fn save_theme(app: AppHandle, theme: Theme) -> Result<(), String> {
    let _guard = SAVE_LOCK.lock().map_err(error)?;
    let paths = paths(&app)?;
    let mut settings = paths.load(theme)?;
    settings.theme = theme;
    paths.save(&settings)
}

#[tauri::command]
pub async fn change_data_directory(
    app: AppHandle,
    directory: PathBuf,
) -> Result<StorageSettings, String> {
    #[cfg(mobile)]
    {
        let _ = (&app, &directory);
        Err("移动设备的资料库由系统管理，请使用导入和导出。".into())
    }
    #[cfg(desktop)]
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SAVE_LOCK.lock().map_err(error)?;
        let paths = paths(&app)?;
        paths.relocate(directory, paths.load(Theme::System)?)
    })
    .await
    .map_err(error)?
}

fn asset_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if id.len() != 64 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("附件 ID 无效".into());
    }
    Ok(library(app)?.join("assets").join(id))
}

#[tauri::command]
pub fn read_asset(app: AppHandle, id: String) -> Result<Response, String> {
    let _guard = SAVE_LOCK.lock().map_err(error)?;
    fs::read(asset_path(&app, &id)?)
        .map(Response::new)
        .map_err(error)
}

#[tauri::command]
pub fn write_asset(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let id = request
        .headers()
        .get("x-motion-asset")
        .and_then(|value| value.to_str().ok())
        .ok_or("附件 ID 无效")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("附件数据无效".into());
    };
    let _guard = SAVE_LOCK.lock().map_err(error)?;
    save_file(asset_path(&app, id)?, bytes)
}

#[cfg(all(desktop, not(feature = "macos-app-store")))]
#[tauri::command]
pub async fn download_image(app: AppHandle, id: String, filename: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut source = File::open(asset_path(&app, &id)?).map_err(error)?;
        let folder = app.path().download_dir().map_err(error)?;
        let path = save_download(&folder, &filename, &mut source).map_err(error)?;
        Ok(reveal_download(&folder, &path))
    })
    .await
    .map_err(error)?
}

#[cfg(any(all(desktop, not(feature = "macos-app-store")), test))]
fn save_download(folder: &Path, filename: &str, source: &mut impl io::Read) -> io::Result<PathBuf> {
    let filename = Path::new(filename);
    let mut stem: String = filename
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("image")
        .chars()
        .take(56)
        .map(|character| {
            if character.is_control() || "<>:\"/\\|?*".contains(character) {
                '-'
            } else {
                character
            }
        })
        .collect();
    stem = stem.trim_matches(['.', ' ']).to_owned();
    if stem.is_empty() {
        stem = "image".into();
    }
    let device = stem.split('.').next().unwrap_or("").to_ascii_uppercase();
    if ["CON", "PRN", "AUX", "NUL"].contains(&device.as_str())
        || (device.len() == 4
            && (device.starts_with("COM") || device.starts_with("LPT"))
            && matches!(device.as_bytes()[3], b'1'..=b'9'))
    {
        stem.insert(0, '_');
    }
    let extension = filename
        .extension()
        .and_then(|value| value.to_str())
        .filter(|value| value.len() <= 12 && value.bytes().all(|byte| byte.is_ascii_alphanumeric()))
        .map(|value| format!(".{value}"))
        .unwrap_or_default();
    fs::create_dir_all(folder)?;
    let mut pending = tempfile::NamedTempFile::new_in(folder)?;
    io::copy(source, &mut pending)?;
    pending.as_file().sync_all()?;
    for number in 0..1000 {
        let name = if number == 0 {
            format!("{stem}{extension}")
        } else {
            format!("{stem} ({number}){extension}")
        };
        let path = folder.join(name);
        match pending.persist_noclobber(&path) {
            Ok(_) => return Ok(path),
            Err(failure) if failure.error.kind() == io::ErrorKind::AlreadyExists => {
                pending = failure.file
            }
            Err(failure) => return Err(failure.error),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "No unique download filename is available",
    ))
}

#[cfg(all(desktop, not(feature = "macos-app-store")))]
fn reveal_download(_folder: &Path, _path: &Path) -> bool {
    #[cfg(target_os = "macos")]
    {
        Command::new("/usr/bin/open")
            .arg("-R")
            .arg(_path)
            .status()
            .is_ok_and(|status| status.success())
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe").arg(_folder).spawn().is_ok()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Command::new("xdg-open").arg(_folder).spawn().is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_download_saves_bytes_without_replacing_an_existing_file() {
        let folder = tempfile::tempdir().unwrap();
        let filename = "../image.png";
        let first = save_download(folder.path(), filename, &mut &b"first"[..]).unwrap();
        let second = save_download(folder.path(), filename, &mut &b"second"[..]).unwrap();
        assert_eq!(first, folder.path().join("image.png"));
        assert_eq!(second, folder.path().join("image (1).png"));
        assert_eq!(fs::read(first).unwrap(), b"first");
        assert_eq!(fs::read(second).unwrap(), b"second");
    }

    fn fixture(root: &Path) -> StoragePaths {
        StoragePaths {
            settings_file: root.join(".motion/settings.json"),
            default_directory: root.join("Documents/motion"),
            legacy_library: root.join("legacy"),
        }
    }

    #[test]
    fn imports_old_spaces_and_attachments_only_once() {
        let temp = tempfile::tempdir().unwrap();
        let paths = fixture(temp.path());
        for (name, bytes) in [
            ("workspace.json", b"original".as_slice()),
            ("spaces.json", b"catalog"),
            ("spaces/second.json", b"second"),
            ("assets/image", b"\x00\xff"),
            ("unrelated.json", b"ignored"),
        ] {
            save_file(paths.legacy_library.join(name), bytes).unwrap();
        }

        let settings = paths.load(Theme::Dark).unwrap();
        let library = settings.library().unwrap();
        assert_eq!(settings.data_directory, paths.default_directory);
        assert!(matches!(settings.theme, Theme::Dark));
        assert_eq!(fs::read(library.join("spaces.json")).unwrap(), b"catalog");
        assert_eq!(
            fs::read(library.join("spaces/second.json")).unwrap(),
            b"second"
        );
        assert_eq!(fs::read(library.join("assets/image")).unwrap(), b"\x00\xff");
        assert!(!library.join("unrelated.json").exists());
        assert!(paths.legacy_library.join("workspace.json").is_file());

        save_file(library.join("workspace.json"), b"edited").unwrap();
        assert!(matches!(
            paths.load(Theme::Light).unwrap().theme,
            Theme::Dark
        ));
        assert_eq!(fs::read(library.join("workspace.json")).unwrap(), b"edited");
    }

    #[test]
    fn changes_directories_without_replacing_an_existing_library() {
        let temp = tempfile::tempdir().unwrap();
        let paths = fixture(temp.path());
        let settings = paths.load(Theme::Light).unwrap();
        let first = settings.library().unwrap();
        save_file(first.join("workspace.json"), b"source").unwrap();
        let unrelated = temp.path().join("new place");
        save_file(unrelated.join("notes.txt"), b"user file").unwrap();
        let moved = paths.relocate(unrelated.clone(), settings).unwrap();
        assert_eq!(
            fs::read(moved.library().unwrap().join("workspace.json")).unwrap(),
            b"source"
        );
        assert_eq!(fs::read(first.join("workspace.json")).unwrap(), b"source");
        assert_eq!(fs::read(unrelated.join("notes.txt")).unwrap(), b"user file");

        let rejected = paths.relocate(paths.default_directory.clone(), moved);
        assert!(rejected.is_err());
        assert_eq!(paths.load(Theme::System).unwrap().data_directory, unrelated);
    }

    #[test]
    fn a_missing_custom_library_does_not_start_an_empty_one() {
        let temp = tempfile::tempdir().unwrap();
        let paths = fixture(temp.path());
        let settings = paths.load(Theme::System).unwrap();
        let directory = temp.path().join("custom");
        fs::create_dir(&directory).unwrap();
        let settings = paths.relocate(directory.clone(), settings).unwrap();
        let library = settings.library().unwrap();
        fs::rename(&library, directory.join("offline")).unwrap();
        assert!(paths.load(Theme::System).is_err());
        assert!(!library.exists());
    }
}

// 资料库无法加载时也可重新授权原目录；不会切到其他目录或覆盖任何文档。
#[cfg(all(target_os = "macos", feature = "macos-app-store"))]
#[tauri::command]
pub async fn reauthorize_data_directory(app: AppHandle, directory: PathBuf) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SAVE_LOCK.lock().map_err(error)?;
        let paths = paths(&app)?;
        let contents =
            load_document(paths.settings_file.clone())?.ok_or("没有可重新授权的资料目录。")?;
        let settings: StorageSettings = serde_json::from_str(&contents).map_err(error)?;
        let selected = fs::canonicalize(directory).map_err(error)?;
        if selected != settings.data_directory {
            return Err("请选择原资料目录，不会替换或覆盖已有资料。".into());
        }
        settings.library()?;
        crate::platform::macos::sandbox::remember(
            paths.settings_file.parent().unwrap(),
            &selected,
        )?;
        paths.load(Theme::System)?;
        Ok(())
    })
    .await
    .map_err(error)?
}
