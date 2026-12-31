//! 两个正式渠道共用同一把进程锁。共享记录只包含目录指向和显示偏好，
//! 书签、凭据和扩展配置仍由各渠道保管，不随资料库复制或同步。
use super::*;
use std::sync::atomic::{AtomicBool, Ordering};

static READY: AtomicBool = AtomicBool::new(false);
const STORE: bool = cfg!(feature = "macos-app-store");
const INVALID: &str = "共享资料库记录无效，请保留现有资料并检查配置。";

pub(super) fn require_ready(paths: &StoragePaths) -> Result<(), String> {
    if paths.shared_root.is_some() && !READY.load(Ordering::Acquire) {
        return Err("请先选择资料库。".into());
    }
    Ok(())
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Language {
    System,
    #[serde(rename = "zh-CN")]
    Chinese,
    En,
}

#[derive(Serialize, Deserialize)]
struct Profile {
    version: u8,
    direct: Option<PathBuf>,
    store: Option<PathBuf>,
    theme: Theme,
    language: Language,
}

impl Profile {
    fn read(root: &Path) -> Result<Option<Self>, String> {
        let Some(text) = load_document(root.join("motion/channels.json"))? else {
            return Ok(None);
        };
        let profile: Self = serde_json::from_str(&text).map_err(|_| INVALID)?;
        if profile.version != 1
            || (profile.direct.is_none() && profile.store.is_none())
            || profile.direct.iter().chain(&profile.store).any(|path| {
                !path.is_absolute()
                    || path
                        .components()
                        .any(|p| p == std::path::Component::ParentDir)
            })
        {
            return Err(INVALID.into());
        }
        Ok(Some(profile))
    }

    fn save(&self, root: &Path) -> Result<(), String> {
        save_document_durable(
            root.join("motion/channels.json"),
            serde_json::to_string_pretty(self).map_err(error)?,
        )
    }

    fn record(&mut self, store: bool, directory: &Path, separate: bool) {
        // 两个路径相同表示共用，手动迁移后另一端仍须确认新位置；不同表示用户选了独立库。
        if !separate && self.direct.is_some() && self.direct == self.store {
            self.direct = Some(directory.to_owned());
            self.store = self.direct.clone();
        } else if store {
            self.store = Some(directory.to_owned());
        } else {
            self.direct = Some(directory.to_owned());
        }
    }
}

// 所有读改写都在 SAVE_LOCK 内完成，避免切换主题时用旧快照覆盖语言或目录。
fn update(paths: &StoragePaths, change: impl FnOnce(&mut Profile)) -> Result<(), String> {
    if let Some(root) = &paths.shared_root {
        let mut profile = Profile::read(root)?.ok_or(INVALID)?;
        change(&mut profile);
        profile.save(root)?;
    }
    Ok(())
}

pub(super) fn commit_change(
    paths: &StoragePaths,
    previous: &StorageSettings,
    next: &StorageSettings,
) -> Result<(), String> {
    let root = paths.shared_root.as_deref().ok_or(INVALID)?;
    let mut profile = Profile::read(root)?.ok_or(INVALID)?;
    profile.record(STORE, &next.data_directory, false);
    profile.theme = next.theme;
    paths.save(next)?;
    if let Err(reason) = profile.save(root) {
        paths.save(previous)?;
        return Err(reason);
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub(crate) enum Choice {
    Open {
        expected: PathBuf,
        selected: PathBuf,
    },
    Separate {
        expected: PathBuf,
    },
}

#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum Startup {
    Ready {
        #[serde(flatten)]
        settings: StorageSettings,
        language: Language,
    },
    Choose {
        candidate: Candidate,
        theme: Theme,
        language: Language,
    },
}

#[derive(Serialize)]
pub(crate) struct Candidate {
    directory: PathBuf,
    current: Option<PathBuf>,
    authorize: bool,
}

impl Candidate {
    fn apply(
        &self,
        paths: &StoragePaths,
        saved: Option<StorageSettings>,
        theme: Theme,
        choice: Choice,
    ) -> Result<StorageSettings, String> {
        match choice {
            Choice::Open { expected, selected } if expected == self.directory => {
                if selected != expected
                    && fs::canonicalize(&selected).map_err(error)?
                        != fs::canonicalize(&expected).map_err(error)?
                {
                    return Err("请选择提示中的资料目录，原有资料不会被替换。".into());
                }
                open_existing(paths, &expected, theme, self.authorize)
            }
            Choice::Separate { expected } if expected == self.directory => {
                // 已有独立库时沿用本地位置，避免将旧默认目录再次迁移到另一份库上。
                if paths.legacy_documents.is_some() {
                    if let Some(current) = &self.current {
                        if exists(&current.join(LIBRARY)).map_err(error)? {
                            return open_existing(paths, current, theme, false);
                        }
                    }
                    if saved.is_none() {
                        // 仅让直装版从自己的文稿或旧配置恢复，排除商店版的共享库。
                        let mut local = paths.clone();
                        local.previous_default = None;
                        return local.load_saved(theme, None);
                    }
                }
                paths.load_saved(theme, saved)
            }
            _ => Err(INVALID.into()),
        }
    }
}

// 另一端已登记时先检查本地配置和旧库，不能提前执行默认库迁移或生成示例。
fn existing(
    paths: &StoragePaths,
    saved: Option<&StorageSettings>,
) -> Result<Option<PathBuf>, String> {
    if let Some(settings) = saved {
        return Ok(Some(settings.data_directory.clone()));
    }
    for path in std::iter::once(&paths.default_directory)
        .chain(&paths.legacy_documents)
        .chain(std::iter::once(&paths.legacy_library))
        .chain(&paths.previous_default)
    {
        if (path != &paths.legacy_library && exists(&path.join(LIBRARY)).map_err(error)?)
            || exists(&path.join("workspace.json")).map_err(error)?
            || exists(&path.join("spaces.json")).map_err(error)?
        {
            return Ok(Some(path.clone()));
        }
    }
    Ok(None)
}

// 只接入已经存在的库。这里不能调用 relocate，它会向空目标复制当前资料。
fn open_existing(
    paths: &StoragePaths,
    directory: &Path,
    theme: Theme,
    authorize: bool,
) -> Result<StorageSettings, String> {
    let settings = StorageSettings {
        data_directory: directory.to_owned(),
        theme,
        custom_directory: true,
    };
    let library = settings.library()?;
    fs::read_dir(&library).map_err(error)?;
    let config = paths.settings_file.parent().ok_or("配置目录无效")?;
    let destination = fs::canonicalize(&library).map_err(error)?;
    let private = fs::canonicalize(config).map_err(error)?;
    if destination.starts_with(&private) || private.starts_with(&destination) {
        return Err(INVALID.into());
    }
    super::super::extensions::check_library_destination(config, &destination)?;
    #[cfg(feature = "macos-app-store")]
    if authorize {
        crate::platform::macos::sandbox::remember(config, directory)?;
    }
    #[cfg(not(feature = "macos-app-store"))]
    let _ = authorize;
    paths.save(&settings)?;
    Ok(settings)
}

fn start(
    paths: &StoragePaths,
    store: bool,
    theme: Theme,
    language: Language,
    choice: Option<Choice>,
) -> Result<Startup, String> {
    let Some(root) = paths.shared_root.as_deref() else {
        return Ok(Startup::Ready {
            settings: paths.load(theme)?,
            language,
        });
    };
    let Some(mut profile) = Profile::read(root)? else {
        if choice.is_some() {
            return Err(INVALID.into());
        }
        // 首次升级仍走原有的恢复和校验流程，采用已保存的主题。
        let settings = paths.load(theme)?;
        let mut profile = Profile {
            version: 1,
            direct: None,
            store: None,
            theme: settings.theme,
            language,
        };
        profile.record(store, &settings.data_directory, false);
        profile.save(root)?;
        return Ok(Startup::Ready { settings, language });
    };

    let (own, other) = if store {
        (&profile.store, &profile.direct)
    } else {
        (&profile.direct, &profile.store)
    };
    let saved = paths.saved(profile.theme)?;
    // 本渠道配置缺失时仍须确认已登记的库，不能按新安装静默初始化。
    let target = if saved.is_none() {
        own.as_ref().or(other.as_ref())
    } else {
        other.as_ref().filter(|_| own.is_none() || own == other)
    };
    let separate = matches!(choice, Some(Choice::Separate { .. }));
    let mut settings = match target {
        Some(directory)
            if !saved.as_ref().is_some_and(|s| {
                s.data_directory == *directory
                    && (s.custom_directory || *directory == paths.default_directory)
            }) =>
        {
            let current = existing(paths, saved.as_ref())?;
            let candidate = Candidate {
                directory: directory.clone(),
                current,
                authorize: store && *directory != paths.default_directory,
            };
            if (*directory == root.join("motion") || *directory == paths.default_directory)
                && candidate.current.as_ref().is_none_or(|p| p == directory)
            {
                // 商店版先安装时直接沿用共享容器，禁止旧默认库迁移把它拆成两份。
                open_existing(paths, directory, profile.theme, false)?
            } else if let Some(decision) = choice {
                candidate.apply(paths, saved, profile.theme, decision)?
            } else {
                return Ok(Startup::Choose {
                    candidate,
                    theme: profile.theme,
                    language: profile.language,
                });
            }
        }
        _ if choice.is_some() => return Err(INVALID.into()),
        _ => paths.load_saved(profile.theme, saved)?,
    };
    if settings.theme != profile.theme {
        settings.theme = profile.theme;
        paths.save(&settings)?;
    }
    if own.as_ref() != Some(&settings.data_directory) {
        profile.record(store, &settings.data_directory, separate);
        profile.save(root)?;
    }
    Ok(Startup::Ready {
        settings,
        language: profile.language,
    })
}

#[tauri::command]
pub(crate) async fn load_storage_settings(
    window: tauri::WebviewWindow,
    initial_theme: Theme,
    initial_language: Language,
    choice: Option<Choice>,
) -> Result<Startup, String> {
    if window.label() != "main" {
        return Err(INVALID.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SAVE_LOCK.lock().map_err(error)?;
        let result = start(
            &paths(window.app_handle())?,
            STORE,
            initial_theme,
            initial_language,
            choice,
        )?;
        READY.store(matches!(result, Startup::Ready { .. }), Ordering::Release);
        Ok(result)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub(crate) fn save_mac_language(app: AppHandle, language: Language) -> Result<(), String> {
    let _guard = SAVE_LOCK.lock().map_err(error)?;
    let paths = paths(&app)?;
    require_ready(&paths)?;
    update(&paths, |profile| profile.language = language)
}

#[cfg(all(test, not(feature = "macos-app-store")))]
mod tests {
    use super::*;

    // 模拟两个签名渠道的隔离路径，不获取本机 App Group 或创建真实书签。
    fn channels(root: &Path) -> (StoragePaths, StoragePaths) {
        let shared = root.join("group");
        let make = |name: &str| {
            let config = root.join(name);
            fs::create_dir_all(&config).unwrap();
            StoragePaths {
                shared_root: Some(shared.clone()),
                settings_file: config.join("settings.json"),
                default_directory: shared.join("motion"),
                previous_default: Some(config.join("motion")),
                legacy_documents: None,
                legacy_library: config,
            }
        };
        (
            make("direct").with_documents(&root.join("Documents")),
            make("store"),
        )
    }

    fn ready(paths: &StoragePaths, store: bool, choice: Option<Choice>) -> StorageSettings {
        match start(paths, store, Theme::Light, Language::En, choice).unwrap() {
            Startup::Ready { settings, .. } => settings,
            _ => panic!("未打开资料库"),
        }
    }

    #[test]
    fn existing_direct_library_requires_exact_grant_and_preserves_both_copies() {
        let temp = tempfile::tempdir().unwrap();
        let (direct, store) = channels(temp.path());
        let old = store.load(Theme::System).unwrap();
        let marker = old.library().unwrap().join("workspace.json");
        fs::write(&marker, b"store").unwrap();
        let custom = temp.path().join("custom");
        fs::create_dir_all(custom.join(LIBRARY)).unwrap();
        fs::write(custom.join("library/workspace.json"), b"direct").unwrap();
        direct
            .save(&StorageSettings {
                data_directory: custom.clone(),
                theme: Theme::Dark,
                custom_directory: true,
            })
            .unwrap();
        let original = fs::read(&store.settings_file).unwrap();
        ready(&direct, false, None);
        for _ in 0..2 {
            let Startup::Choose {
                candidate,
                theme,
                language,
            } = start(&store, true, Theme::Light, Language::Chinese, None).unwrap()
            else {
                panic!()
            };
            assert!(candidate.authorize && candidate.current == Some(old.data_directory.clone()));
            assert!(theme == Theme::Dark && language == Language::En);
            let wrong = Choice::Open {
                expected: custom.clone(),
                selected: old.data_directory.clone(),
            };
            assert!(start(&store, true, Theme::Light, Language::Chinese, Some(wrong)).is_err());
            assert_eq!(fs::read(&store.settings_file).unwrap(), original);
        }
        let choice = Choice::Open {
            expected: custom.clone(),
            selected: custom.clone(),
        };
        assert_eq!(ready(&store, true, Some(choice)).data_directory, custom);
        update(&store, |p| p.language = Language::Chinese).unwrap();
        update(&direct, |p| p.theme = Theme::System).unwrap();
        assert!(matches!(
            start(&direct, false, Theme::Light, Language::En, None).unwrap(),
            Startup::Ready {
                settings: StorageSettings {
                    theme: Theme::System,
                    ..
                },
                language: Language::Chinese
            }
        ));
        assert_eq!(ready(&store, true, None).data_directory, custom);
        assert_eq!(fs::read(marker).unwrap(), b"store");
        assert_eq!(
            fs::read(custom.join("library/workspace.json")).unwrap(),
            b"direct"
        );
        assert!(!custom.join("library/channels.json").exists());
        assert!(!direct.default_directory.exists());
    }

    #[test]
    fn store_first_reuses_group_and_relocation_requires_confirmation() {
        let temp = tempfile::tempdir().unwrap();
        let (direct, store) = channels(temp.path());
        let original = ready(&store, true, None).data_directory;
        for _ in 0..2 {
            assert_eq!(ready(&direct, false, None).data_directory, original);
            assert!(!direct.default_directory.exists());
        }
        let moved = temp.path().join("moved");
        fs::create_dir_all(&moved).unwrap();
        direct
            .relocate(moved.clone(), direct.load(Theme::System).unwrap())
            .unwrap();
        assert!(matches!(
            start(&store, true, Theme::System, Language::En, None).unwrap(),
            Startup::Choose { .. }
        ));
        let choice = Choice::Separate { expected: moved };
        assert_eq!(ready(&store, true, Some(choice)).data_directory, original);
        assert_eq!(ready(&store, true, None).data_directory, original);
    }

    #[test]
    fn failed_shared_write_restores_the_previous_local_pointer() {
        use std::os::unix::fs::PermissionsExt;
        let temp = tempfile::tempdir().unwrap();
        let (direct, store) = channels(temp.path());
        let original = ready(&direct, false, None);
        let moved = temp.path().join("moved");
        fs::create_dir_all(&moved).unwrap();
        let root = &store.default_directory;
        let permissions = fs::metadata(root).unwrap().permissions();
        fs::set_permissions(root, fs::Permissions::from_mode(0o500)).unwrap();
        let result = direct.relocate(moved.clone(), original.clone());
        fs::set_permissions(root, permissions).unwrap();
        assert!(result.is_err());
        assert!(moved.join(LIBRARY).is_dir());
        assert_eq!(
            ready(&direct, false, None).data_directory,
            original.data_directory
        );
    }

    #[test]
    fn no_example_library_before_choice_or_on_corrupt_record() {
        let temp = tempfile::tempdir().unwrap();
        let (direct, store) = channels(temp.path());
        let expected = ready(&direct, false, None).data_directory;
        assert!(matches!(
            start(&store, true, Theme::Light, Language::En, None).unwrap(),
            Startup::Choose { .. }
        ));
        let record = store.default_directory.join("channels.json");
        fs::write(&record, b"{}").unwrap();
        assert!(start(
            &store,
            true,
            Theme::Light,
            Language::En,
            Some(Choice::Separate { expected })
        )
        .is_err());
        let before = direct.load(Theme::System).unwrap();
        assert!(direct
            .commit_change(
                &before,
                &StorageSettings {
                    theme: Theme::Dark,
                    ..before.clone()
                }
            )
            .is_err());
        assert!(direct.load(Theme::System).unwrap().theme == before.theme);
        assert_eq!(fs::read(record).unwrap(), b"{}");
        assert!(!store.settings_file.exists());
        assert!(!store.default_directory.join(LIBRARY).exists());
    }
}
