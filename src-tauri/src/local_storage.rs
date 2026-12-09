use crate::{load_document, recover_workspace_move, save_document, save_file, SAVE_LOCK};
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

const LIBRARY: &str = "library";
const LIBRARY_ITEMS: [&str; 4] = ["workspace.json", "spaces.json", "spaces", "assets"];
static PROFILE_LOCK: Mutex<Option<File>> = Mutex::new(None);

pub(crate) fn release_profile_lock() {
    // Tauri can start the replacement process before the current process exits.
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

fn legacy_library(current: PathBuf) -> Result<PathBuf, String> {
    let has_library = |directory: &Path| -> Result<bool, String> {
        for item in ["workspace.json", "spaces.json"] {
            if exists(&directory.join(item)).map_err(error)? {
                return Ok(true);
            }
        }
        Ok(false)
    };
    if !has_library(&current)? {
        if let Some(parent) = current.parent() {
            let previous = parent.join("app.motionworkspace.local");
            if has_library(&previous)? {
                return Ok(previous);
            }
        }
    }
    Ok(current)
}

fn paths(app: &AppHandle) -> Result<StoragePaths, String> {
    let resolver = app.path();
    let home = resolver.home_dir().map_err(error)?;
    // Tauri resolves Windows Known Folders and Linux XDG user directories.
    let documents = resolver.document_dir();
    #[cfg(target_os = "linux")]
    let documents = documents.or_else(|_| Ok::<_, tauri::Error>(home.join("Documents")));
    let documents = documents.map_err(error)?;
    let config = home.join(".motion");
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
        legacy_library: resolver.app_data_dir().map_err(error)?,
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
    // Publish the completed copy as one directory on the destination filesystem.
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
            settings.library()?;
            return Ok(settings);
        }

        fs::create_dir_all(&self.default_directory).map_err(error)?;
        let library = self.default_directory.join(LIBRARY);
        if !exists(&library).map_err(error)? {
            let source = if exists(&self.default_directory.join("workspace.json")).map_err(error)? {
                self.default_directory.clone()
            } else {
                legacy_library(self.legacy_library.clone())?
            };
            recover_workspace_move(&source)?;
            copy_library(&source, &self.default_directory)?;
        }
        let settings = StorageSettings {
            data_directory: self.default_directory.clone(),
            theme: initial_theme,
        };
        settings.library()?;
        self.save(&settings)?;
        Ok(settings)
    }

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
        copy_library(&source, &base)?;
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

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(root: &Path) -> StoragePaths {
        StoragePaths {
            settings_file: root.join(".motion/settings.json"),
            default_directory: root.join("Documents/motion"),
            legacy_library: root.join("legacy"),
        }
    }

    #[test]
    fn imports_the_previous_bundle_ids_library_without_removing_it() {
        let temp = tempfile::tempdir().unwrap();
        let previous = temp.path().join("app.motionworkspace.local");
        let current = temp.path().join("org.bitlap.motion");
        save_file(previous.join("workspace.json"), b"old workspace").unwrap();
        save_file(previous.join("assets/image"), b"old image").unwrap();
        let mut paths = fixture(temp.path());
        paths.legacy_library = current;
        let library = paths.load(Theme::System).unwrap().library().unwrap();
        assert_eq!(
            fs::read(library.join("workspace.json")).unwrap(),
            b"old workspace"
        );
        assert_eq!(
            fs::read(library.join("assets/image")).unwrap(),
            b"old image"
        );
        assert!(previous.join("workspace.json").is_file());
    }

    #[test]
    fn prefers_the_current_bundle_ids_library_when_both_exist() {
        let temp = tempfile::tempdir().unwrap();
        let current = temp.path().join("org.bitlap.motion");
        save_file(current.join("spaces.json"), b"current catalog").unwrap();
        save_file(
            temp.path().join("app.motionworkspace.local/workspace.json"),
            b"old workspace",
        )
        .unwrap();
        assert_eq!(legacy_library(current.clone()).unwrap(), current);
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
