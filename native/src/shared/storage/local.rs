//! 本机资料库配置、进程锁与目录迁移；移动端路径始终由系统沙盒解析。
#[cfg(any(desktop, test))]
use super::library_copy::copy_library;
use super::{
    files::{load_document, save_document_durable, save_file},
    library_copy::{create_directory, exists, import_legacy_library, LIBRARY},
    library_migration,
    workspace_store::recover_workspace_move,
    SAVE_LOCK,
};
use serde::{Deserialize, Serialize};
#[cfg(any(all(desktop, not(feature = "macos-app-store")), test))]
use std::io;
use std::{
    fs::{self, File, OpenOptions},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{
    ipc::{Request, Response},
    AppHandle, Manager,
};

#[cfg(all(desktop, not(feature = "macos-app-store")))]
use std::process::Command;

static PROFILE_LOCK: Mutex<Vec<File>> = Mutex::new(Vec::new());

pub(crate) fn release_profile_lock() {
    #[cfg(all(target_os = "macos", feature = "macos-app-store"))]
    crate::platform::macos::sandbox::release();
    // Tauri 可能在当前进程退出前启动替代进程，因此需先释放配置锁。
    PROFILE_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clear();
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    System,
    Light,
    Dark,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageSettings {
    data_directory: PathBuf,
    theme: Theme,
}

struct StoragePaths {
    settings_file: PathBuf,
    default_directory: PathBuf,
    legacy_library: PathBuf,
    previous_default: Option<PathBuf>,
    shared_root: Option<PathBuf>,
}

fn error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn acquire_profile_locks(config: &Path, shared: Option<&Path>) -> Result<Vec<File>, String> {
    let mut paths = vec![config.join("motion.lock")];
    if let Some(shared) = shared {
        // 两渠道的设置和书签可各自保存，但共享资料库只允许一个进程使用。
        paths.push(shared.join("motion/motion.lock"));
    }
    let mut files = Vec::new();
    for path in paths {
        create_directory(path.parent().ok_or("配置目录无效")?).map_err(error)?;
        let file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(path)
            .map_err(error)?;
        file.try_lock()
            .map_err(|_| "无法锁定配置目录，请关闭其他 Motion 窗口后重试")?;
        files.push(file);
    }
    Ok(files)
}

// 旧的直装包与本地 Release 曾共用 ~/.motion。只检查配置记录，绝不探测受保护的容器，
// 也不能把普通自选目录的权限错误当成新装，导致用户看到空白库。
#[cfg(any(all(target_os = "macos", not(feature = "macos-app-store")), test))]
fn separate_release_profile(
    home: &Path,
    private: &Path,
    previous: Option<&Path>,
    bundle: &str,
) -> Result<bool, String> {
    if exists(&private.join("unsigned-release/config/settings.json")).map_err(error)? {
        return Ok(true);
    }
    if let Some(contents) = load_document(home.join(".motion/settings.json"))? {
        let settings: StorageSettings = serde_json::from_str(&contents).map_err(error)?;
        let group = settings
            .data_directory
            .strip_prefix(home.join("Library/Group Containers"))
            .ok()
            .and_then(|relative| relative.iter().next())
            .and_then(|name| name.to_str());
        return Ok(group.is_some_and(|name| name.ends_with(&format!(".{bundle}.library"))));
    }
    // 没有设置文件的旧版可能仍有本地资料，不改变原有导入流程。
    if let Some(previous) = previous {
        if exists(&previous.join(LIBRARY)).map_err(error)?
            || exists(&previous.join("workspace.json")).map_err(error)?
        {
            return Ok(false);
        }
    }
    Ok(
        !exists(&private.join("motion").join(LIBRARY)).map_err(error)?
            && !exists(&private.join("motion/workspace.json")).map_err(error)?
            && !exists(&private.join("workspace.json")).map_err(error)?,
    )
}

#[cfg(all(target_os = "macos", not(feature = "macos-app-store")))]
fn local_mac_profile(
    home: &Path,
    private: &Path,
    previous: Option<&Path>,
    bundle: &str,
) -> Result<bool, String> {
    // 整个进程只选择一次，避免运行中切换到另一个配置目录或绕过已持有的锁。
    static SEPARATE: std::sync::OnceLock<Result<bool, String>> = std::sync::OnceLock::new();
    SEPARATE
        .get_or_init(|| separate_release_profile(home, private, previous, bundle))
        .clone()
}

fn paths(app: &AppHandle) -> Result<StoragePaths, String> {
    let resolver = app.path();
    #[cfg(all(desktop, not(feature = "macos-app-store")))]
    let development_profile = if cfg!(debug_assertions) {
        std::env::var_os("MOTION_DEV_PROFILE_DIR").filter(|path| !path.is_empty())
    } else {
        None
    };
    #[cfg(any(mobile, feature = "macos-app-store"))]
    let development_profile: Option<std::ffi::OsString> = None;
    #[cfg(target_os = "macos")]
    let shared_root = if development_profile.is_some() {
        None
    } else {
        crate::platform::macos::shared_profile::directory(&app.config().identifier)?
    };
    #[cfg(not(target_os = "macos"))]
    let shared_root: Option<PathBuf> = None;
    let unsigned_debug = cfg!(target_os = "macos")
        && cfg!(debug_assertions)
        && shared_root.is_none()
        && development_profile.is_none();

    #[cfg(any(mobile, feature = "macos-app-store"))]
    let (config, data, legacy_library, previous_default) = {
        let mut private = resolver.app_data_dir().map_err(error)?;
        if unsigned_debug {
            private = private.join("unsigned-debug");
        }
        // 移动端使用应用私有目录，macOS 商店版通过系统 App Group 统一资料。
        let previous = shared_root.as_ref().map(|_| private.join("motion"));
        (
            private.join("config"),
            shared_root.clone().unwrap_or_else(|| private.clone()),
            private,
            previous,
        )
    };
    #[cfg(all(desktop, not(feature = "macos-app-store")))]
    let (config, data, legacy_library, previous_default) = {
        if let Some(profile) = development_profile {
            let home = std::path::absolute(profile).map_err(error)?;
            (
                home.join(".motion"),
                home.join("ApplicationData"),
                home.join("legacy-library"),
                Some(home.join("Documents/motion")),
            )
        } else {
            let home = resolver.home_dir().map_err(error)?;
            let private = resolver.app_local_data_dir().map_err(error)?;
            let documents = resolver.document_dir().ok();
            #[cfg(target_os = "linux")]
            let documents = Some(documents.unwrap_or_else(|| home.join("Documents")));
            let previous = documents.map(|path| path.join("motion"));
            #[cfg(target_os = "macos")]
            let separate_release = !unsigned_debug
                && shared_root.is_none()
                && local_mac_profile(
                    &home,
                    &private,
                    previous.as_deref(),
                    &app.config().identifier,
                )?;
            #[cfg(not(target_os = "macos"))]
            let separate_release = false;
            if unsigned_debug || separate_release {
                let private = private.join(if unsigned_debug {
                    "unsigned-debug"
                } else {
                    "unsigned-release"
                });
                (private.join("config"), private.clone(), private, None)
            } else {
                (
                    home.join(".motion"),
                    shared_root.clone().unwrap_or(private),
                    resolver.app_data_dir().map_err(error)?,
                    previous,
                )
            }
        }
    };
    let mut locks = PROFILE_LOCK.lock().map_err(error)?;
    if locks.is_empty() {
        *locks = acquire_profile_locks(&config, shared_root.as_deref())?;
    }
    Ok(StoragePaths {
        settings_file: config.join("settings.json"),
        default_directory: data.join("motion"),
        legacy_library,
        previous_default,
        shared_root,
    })
}

pub(crate) fn config_directory(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(paths(app)?
        .settings_file
        .parent()
        .ok_or("配置目录无效")?
        .to_owned())
}

impl StoragePaths {
    fn save(&self, settings: &StorageSettings) -> Result<(), String> {
        save_document_durable(
            self.settings_file.clone(),
            serde_json::to_string_pretty(settings).map_err(error)?,
        )
    }

    fn migrate_previous_default(
        &self,
        settings: StorageSettings,
    ) -> Result<StorageSettings, String> {
        let Some(previous) = &self.previous_default else {
            return Ok(settings);
        };
        let config = self.settings_file.parent().ok_or("配置目录无效")?;
        let pending = library_migration::pending(config)?;
        if settings.data_directory == self.default_directory && !pending {
            return Ok(settings);
        }
        let is_previous = settings.data_directory == *previous
            || fs::canonicalize(&settings.data_directory)
                .ok()
                .zip(fs::canonicalize(previous).ok())
                .is_some_and(|(current, old)| current == old);
        if !is_previous && !pending {
            return Ok(settings);
        }
        let switched = settings.data_directory == self.default_directory;
        if !is_previous && !switched {
            return Err("资料库迁移记录与当前设置不一致，请保留现有资料并检查设置。".into());
        }
        if !pending {
            // 原库缺失时停止，不能把未下载或不可访问的资料误当作空库。
            settings.library()?;
            recover_workspace_move(&previous.join(LIBRARY))?;
        }
        let migrated = StorageSettings {
            data_directory: self.default_directory.clone(),
            ..settings
        };
        library_migration::migrate(
            config,
            &previous.join(LIBRARY),
            &self.default_directory,
            switched,
            self.shared_root.is_some(),
            || self.save(&migrated),
        )?;
        Ok(migrated)
    }

    fn load(&self, initial_theme: Theme) -> Result<StorageSettings, String> {
        if let Some(contents) = load_document(self.settings_file.clone())? {
            let settings: StorageSettings = serde_json::from_str(&contents).map_err(error)?;
            #[cfg(mobile)]
            let settings = StorageSettings {
                data_directory: self.default_directory.clone(),
                ..settings
            };
            let settings = self.migrate_previous_default(settings)?;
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

        if let Some(previous) = &self.previous_default {
            let config = self.settings_file.parent().ok_or("配置目录无效")?;
            if library_migration::pending(config)?
                || exists(&previous.join(LIBRARY)).map_err(error)?
            {
                return self.migrate_previous_default(StorageSettings {
                    data_directory: previous.clone(),
                    theme: initial_theme,
                });
            }
        }

        create_directory(&self.default_directory).map_err(error)?;
        let library = self.default_directory.join(LIBRARY);
        if !exists(&library).map_err(error)? {
            let source = if exists(&self.default_directory.join("workspace.json")).map_err(error)? {
                &self.default_directory
            } else if let Some(previous) = self
                .previous_default
                .as_ref()
                .filter(|path| path.join("workspace.json").is_file())
            {
                previous
            } else {
                &self.legacy_library
            };
            recover_workspace_move(source)?;
            import_legacy_library(source, &self.default_directory)?;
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
        #[cfg(target_os = "macos")]
        super::extensions::check_library_destination(&config, &destination)?;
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
    asset_bytes(&app, &id).map(Response::new)
}

pub(crate) fn asset_bytes(app: &AppHandle, id: &str) -> Result<Vec<u8>, String> {
    let _guard = SAVE_LOCK.lock().map_err(error)?;
    fs::read(asset_path(app, id)?).map_err(error)
}

#[tauri::command]
pub fn write_asset(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let id = request
        .headers()
        .get("x-motion-asset")
        .and_then(|value| value.to_str().ok())
        .ok_or("附件 ID 无效")?;
    let bytes = crate::shared::binary_body(request.body())?;
    store_asset(&app, id, &bytes)
}

pub(crate) fn store_asset(app: &AppHandle, id: &str, bytes: &[u8]) -> Result<(), String> {
    let _guard = SAVE_LOCK.lock().map_err(error)?;
    save_file(asset_path(app, id)?, bytes)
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
            default_directory: root.join("ApplicationData/motion"),
            legacy_library: root.join("legacy"),
            previous_default: Some(root.join("Documents/motion")),
            shared_root: None,
        }
    }

    #[test]
    fn local_release_keeps_official_settings_and_existing_custom_libraries_separate() {
        let temporary = tempfile::tempdir().unwrap();
        let home = temporary.path();
        let private = home.join("ApplicationData");
        let paths = fixture(home);
        let separate = || {
            separate_release_profile(
                home,
                &private,
                paths.previous_default.as_deref(),
                "org.example.motion",
            )
        };
        assert!(separate().unwrap());
        fs::create_dir_all(home.join("Documents/motion/library")).unwrap();
        assert!(!separate().unwrap());
        let mut settings = StorageSettings {
            data_directory: home
                .join("Library/Group Containers/TESTTEAM00.org.example.motion.library/motion"),
            theme: Theme::Dark,
        };
        paths.save(&settings).unwrap();
        let original = fs::read(&paths.settings_file).unwrap();
        assert!(separate().unwrap());
        assert_eq!(original, fs::read(&paths.settings_file).unwrap());
        assert!(!settings.data_directory.exists());

        settings.data_directory = home.join("Library/Group Containers/other.custom/motion");
        paths.save(&settings).unwrap();
        assert!(!separate().unwrap());
        settings.data_directory = home.join("my-library");
        paths.save(&settings).unwrap();
        assert!(!separate().unwrap());
        assert!(paths.load(Theme::System).is_err());
        save_document_durable(
            private.join("unsigned-release/config/settings.json"),
            serde_json::to_string(&settings).unwrap(),
        )
        .unwrap();
        assert!(separate().unwrap());
    }

    #[test]
    fn new_profiles_use_application_data_without_creating_a_documents_folder() {
        let temp = tempfile::tempdir().unwrap();
        let paths = fixture(temp.path());
        let settings = paths.load(Theme::Light).unwrap();
        assert_eq!(
            settings.data_directory,
            temp.path().join("ApplicationData/motion")
        );
        assert!(settings.library().unwrap().is_dir());
        assert!(!temp.path().join("Documents").exists());
    }

    #[test]
    fn official_channels_share_one_library_and_lock_despite_separate_settings() {
        let temp = tempfile::tempdir().unwrap();
        let shared = temp.path().join("SharedGroup");
        let mut direct = fixture(&temp.path().join("Direct"));
        direct.default_directory = shared.join("motion");
        direct.shared_root = Some(shared.clone());
        let mut store = fixture(&temp.path().join("Store"));
        store.default_directory = direct.default_directory.clone();
        store.previous_default = Some(temp.path().join("Store/Sandbox/motion"));
        store.shared_root = Some(shared.clone());
        let old = direct.previous_default.as_ref().unwrap();
        save_file(old.join("library/workspace.json"), b"same documents").unwrap();
        // 两边原来有完全一致的库时，切换可直接采用共享副本，并归档另一份旧库。
        save_file(
            store
                .previous_default
                .as_ref()
                .unwrap()
                .join("library/workspace.json"),
            b"same documents",
        )
        .unwrap();
        let first = direct.load(Theme::Dark).unwrap();
        let second = store.load(Theme::Light).unwrap();
        assert_eq!(first.library().unwrap(), second.library().unwrap());
        save_file(
            first.library().unwrap().join("workspace.json"),
            b"shared edit",
        )
        .unwrap();
        assert_eq!(
            fs::read(
                store
                    .load(Theme::Light)
                    .unwrap()
                    .library()
                    .unwrap()
                    .join("workspace.json")
            )
            .unwrap(),
            b"shared edit"
        );
        let locks =
            acquire_profile_locks(direct.settings_file.parent().unwrap(), Some(&shared)).unwrap();
        assert!(
            acquire_profile_locks(store.settings_file.parent().unwrap(), Some(&shared)).is_err()
        );
        drop(locks);
        assert!(
            acquire_profile_locks(store.settings_file.parent().unwrap(), Some(&shared)).is_ok()
        );
    }

    #[test]
    fn divergent_old_channel_libraries_never_overwrite_shared_data() {
        let temp = tempfile::tempdir().unwrap();
        let mut paths = fixture(temp.path());
        paths.shared_root = Some(temp.path().join("SharedGroup"));
        paths.default_directory = paths.shared_root.as_ref().unwrap().join("motion");
        save_file(
            paths.default_directory.join("library/workspace.json"),
            b"shared data",
        )
        .unwrap();
        let old = paths.previous_default.as_ref().unwrap();
        save_file(old.join("library/workspace.json"), b"other channel data").unwrap();
        assert!(paths.load(Theme::System).is_err());
        assert_eq!(
            fs::read(old.join("library/workspace.json")).unwrap(),
            b"other channel data"
        );
        assert_eq!(
            fs::read(paths.default_directory.join("library/workspace.json")).unwrap(),
            b"shared data"
        );
    }

    #[test]
    fn upgrades_document_libraries_with_or_without_saved_settings() {
        for saved in [true, false] {
            let temp = tempfile::tempdir().unwrap();
            let paths = fixture(temp.path());
            let old = paths.previous_default.as_ref().unwrap();
            save_file(old.join("library/workspace.json"), b"existing documents").unwrap();
            save_file(old.join("library/assets/image"), b"\x00\xff").unwrap();
            if saved {
                paths
                    .save(&StorageSettings {
                        data_directory: old.clone(),
                        theme: Theme::Dark,
                    })
                    .unwrap();
            }
            let settings = paths.load(Theme::Dark).unwrap();
            assert_eq!(settings.data_directory, paths.default_directory);
            assert!(matches!(settings.theme, Theme::Dark));
            assert_eq!(
                fs::read(settings.library().unwrap().join("workspace.json")).unwrap(),
                b"existing documents"
            );
            assert!(!old.exists());
            save_file(
                settings.library().unwrap().join("workspace.json"),
                b"new edit",
            )
            .unwrap();
            let reloaded = paths.load(Theme::System).unwrap();
            assert_eq!(
                fs::read(reloaded.library().unwrap().join("workspace.json")).unwrap(),
                b"new edit"
            );
            assert!(!old.exists());
        }
    }

    #[test]
    fn a_missing_document_library_never_creates_an_empty_replacement() {
        let temp = tempfile::tempdir().unwrap();
        let paths = fixture(temp.path());
        let old = paths.previous_default.as_ref().unwrap();
        paths
            .save(&StorageSettings {
                data_directory: old.clone(),
                theme: Theme::Light,
            })
            .unwrap();
        assert!(paths.load(Theme::System).is_err());
        assert!(!paths.default_directory.exists());
        let saved: StorageSettings =
            serde_json::from_str(&fs::read_to_string(&paths.settings_file).unwrap()).unwrap();
        assert_eq!(saved.data_directory, *old);
    }

    #[test]
    fn mobile_and_store_sandbox_defaults_do_not_import_the_dmg_document_library() {
        for platform in ["ios", "android", "macos-store"] {
            let temp = tempfile::tempdir().unwrap();
            let mut paths = fixture(&temp.path().join(platform));
            let old = paths.previous_default.take().unwrap();
            paths.legacy_library = paths.default_directory.parent().unwrap().to_owned();
            save_file(old.join("library/workspace.json"), b"separate channel").unwrap();
            let settings = paths.load(Theme::System).unwrap();
            assert!(!settings.library().unwrap().join("workspace.json").exists());
            assert_eq!(
                fs::read(old.join("library/workspace.json")).unwrap(),
                b"separate channel"
            );
        }
    }

    #[test]
    fn explicitly_selected_custom_directories_are_preserved() {
        let temp = tempfile::tempdir().unwrap();
        let paths = fixture(temp.path());
        let selected = temp.path().join("Documents/custom-library");
        fs::create_dir_all(&selected).unwrap();
        let settings = paths.load(Theme::System).unwrap();
        let settings = paths.relocate(selected.clone(), settings).unwrap();
        save_file(
            settings.library().unwrap().join("workspace.json"),
            b"custom",
        )
        .unwrap();
        assert_eq!(paths.load(Theme::System).unwrap().data_directory, selected);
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
