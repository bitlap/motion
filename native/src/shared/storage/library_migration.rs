//! 默认目录迁移保留源库。旧版归档事务仅用于续接已经落盘的日志。
use super::{
    files::load_document,
    library_copy::{copy_library, exists, fingerprint, sync_directory, verify_remaining, LIBRARY},
};
#[cfg(test)]
use super::{
    files::save_document_durable,
    library_copy::{check_copy_target, create_directory},
};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

const JOURNAL: &str = "library-location-migration.json";
const INVALID: &str = "资料库迁移校验失败，请保留现有资料并重试。";
const CHANGED: &str = "迁移期间资料发生变化，请保留现有资料并核对两个目录。";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Migration {
    source: std::path::PathBuf,
    destination: std::path::PathBuf,
    backup_name: String,
    digest: String,
}

fn error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

// 副本落盘后若配置写入失败，下次只接受逐文件完全相同的副本。
pub(super) fn verify_same(source: &Path, destination: &Path) -> Result<(), String> {
    for path in [source, destination] {
        if !fs::symlink_metadata(path).map_err(error)?.is_dir() {
            return Err(INVALID.into());
        }
    }
    if fs::canonicalize(source).map_err(error)? == fs::canonicalize(destination).map_err(error)? {
        return Ok(());
    }
    let original = fingerprint(source).map_err(error)?;
    if original != fingerprint(destination).map_err(error)?
        || original != fingerprint(source).map_err(error)?
    {
        return Err("两个资料库内容不同，已保留两份，请先核对后再切换。".into());
    }
    Ok(())
}

pub(super) fn copy_or_verify(source: &Path, base: &Path) -> Result<(), String> {
    let destination = base.join(LIBRARY);
    if exists(&destination).map_err(error)? {
        verify_same(source, &destination)?;
        return sync_directory(base).map_err(error);
    }
    copy_library(source, base)
}

pub(super) fn pending(config: &Path) -> Result<bool, String> {
    exists(&config.join(JOURNAL)).map_err(error)
}

impl Migration {
    fn validate(&self, source: &Path, base: &Path) -> Result<(), String> {
        if self.source != source
            || self.destination != base.join(LIBRARY)
            || !source.is_absolute()
            || !base.is_absolute()
            || source.starts_with(base)
            || base.starts_with(source)
            || !self.backup_name.starts_with("previous-library-")
            || !self
                .backup_name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || self.digest.len() != 64
            || !self.digest.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err(INVALID.into());
        }
        Ok(())
    }

    fn matches(&self, path: &Path) -> Result<(), String> {
        if fingerprint(path).map_err(error)? != self.digest {
            return Err(CHANGED.into());
        }
        Ok(())
    }

    fn prepare(&self, base: &Path) -> Result<(), String> {
        self.matches(&self.source)?;
        if !exists(&self.destination).map_err(error)? {
            copy_library(&self.source, base)?;
        }
        self.matches(&self.destination)?;
        self.matches(&self.source)?;
        sync_directory(base).map_err(error)
    }

    fn finish(&self, base: &Path, config: &Path) -> Result<(), String> {
        let backup = base.join(&self.backup_name);
        let metadata = fs::symlink_metadata(&backup).map_err(error)?;
        if !metadata.is_dir() {
            return Err(INVALID.into());
        }
        let parent = self.source.parent().ok_or(INVALID)?;
        // 旧版已经移走的库继续完成归档；尚在原位的库只做校验，不再移走。
        let retired = parent.join(format!(".motion-migrated-{}", self.backup_name));
        if !exists(&backup.join(LIBRARY)).map_err(error)? {
            if !exists(&retired).map_err(error)? {
                self.matches(&self.source)?;
                fs::remove_file(config.join(JOURNAL)).map_err(error)?;
                return sync_directory(config).map_err(error);
            }
            self.matches(&retired)?;
            copy_library(&retired, &backup)?;
        }
        self.matches(&backup.join(LIBRARY))?;
        if exists(&retired).map_err(error)? {
            verify_remaining(&retired, &backup.join(LIBRARY)).map_err(error)?;
            fs::remove_dir_all(&retired).map_err(error)?;
            sync_directory(parent).map_err(error)?;
        }
        // 若系统或用户后来重新创建了旧库，绝不清理；父目录有其他文件时也保持原样。
        if !exists(&self.source).map_err(error)?
            && fs::symlink_metadata(parent).is_ok_and(|m| m.is_dir())
            && fs::read_dir(parent).map_err(error)?.next().is_none()
        {
            fs::remove_dir(parent).map_err(error)?;
            sync_directory(parent.parent().ok_or(INVALID)?).map_err(error)?;
        }
        fs::remove_file(config.join(JOURNAL)).map_err(error)?;
        sync_directory(config).map_err(error)
    }
}

// 仅供测试模拟旧版本落盘时的状态，新安装和升级都不会创建这种归档事务。
#[cfg(test)]
pub(super) fn migrate(
    config: &Path,
    source: &Path,
    base: &Path,
    switched: bool,
    commit: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let journal = config.join(JOURNAL);
    if !pending(config)? {
        create_directory(base).map_err(error)?;
        check_copy_target(source, base).map_err(error)?;
        let digest = fingerprint(source).map_err(error)?;
        if exists(&base.join(LIBRARY)).map_err(error)? {
            return Err(INVALID.into());
        }
        let backup = tempfile::Builder::new()
            .prefix("previous-library-")
            .tempdir_in(base)
            .map_err(error)?
            .keep();
        let migration = Migration {
            source: source.to_owned(),
            destination: base.join(LIBRARY),
            backup_name: backup
                .file_name()
                .unwrap()
                .to_str()
                .ok_or(INVALID)?
                .to_owned(),
            digest,
        };
        migration.validate(source, base)?;
        save_document_durable(journal, serde_json::to_string(&migration).map_err(error)?)?;
    }
    resume(config, source, base, switched, commit)
}

pub(super) fn resume(
    config: &Path,
    source: &Path,
    base: &Path,
    switched: bool,
    commit: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let contents = load_document(config.join(JOURNAL))?.ok_or(INVALID)?;
    let migration: Migration = serde_json::from_str(&contents).map_err(error)?;
    migration.validate(source, base)?;
    if switched {
        if !fs::symlink_metadata(&migration.destination).is_ok_and(|m| m.is_dir()) {
            return Err(INVALID.into());
        }
    } else {
        migration.prepare(base)?;
        commit()?;
    }
    migration.finish(base, config)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shared::storage::files::save_file;

    fn fixture(root: &Path) -> (std::path::PathBuf, std::path::PathBuf, std::path::PathBuf) {
        let config = root.join("config");
        let source = root.join("Documents/motion/library");
        let target = root.join("ApplicationData/motion");
        for (name, bytes) in [
            ("workspace.json", b"workspace".as_slice()),
            ("spaces.json", b"catalog"),
            ("spaces/project.json", b"project"),
            ("assets/image", b"\x00\xff\x01"),
            ("user-notes/extra.txt", b"keep unknown files"),
        ] {
            save_file(source.join(name), bytes).unwrap();
        }
        (config, source, target)
    }

    fn plan(config: &Path) -> Migration {
        serde_json::from_str(&fs::read_to_string(config.join(JOURNAL)).unwrap()).unwrap()
    }

    #[test]
    fn verifies_switches_and_keeps_original_and_other_documents() {
        let temp = tempfile::tempdir().unwrap();
        let (config, source, target) = fixture(temp.path());
        save_file(
            source.join("assets/large-image"),
            &vec![0xaa; 128 * 1024 + 7],
        )
        .unwrap();
        let expected = fingerprint(&source).unwrap();
        let note = source.parent().unwrap().join("unrelated.txt");
        fs::write(&note, b"user document").unwrap();
        migrate(&config, &source, &target, false, || {
            assert!(source.exists());
            assert_eq!(fingerprint(&target.join(LIBRARY)).unwrap(), expected);
            save_document_durable(config.join("settings.json"), "committed".into())
        })
        .unwrap();
        assert!(source.exists());
        assert_eq!(fs::read(note).unwrap(), b"user document");
        assert_eq!(fingerprint(&target.join(LIBRARY)).unwrap(), expected);
        assert_eq!(fingerprint(&source).unwrap(), expected);
        assert!(!pending(&config).unwrap());
    }

    #[test]
    fn failed_settings_commit_keeps_source_and_reuses_verified_copy() {
        let temp = tempfile::tempdir().unwrap();
        let (config, source, target) = fixture(temp.path());
        assert!(migrate(&config, &source, &target, false, || Err(
            "simulated disk full".into()
        ))
        .is_err());
        assert!(source.exists());
        let backup_name = plan(&config).backup_name;
        migrate(&config, &source, &target, false, || Ok(())).unwrap();
        assert!(source.exists());
        assert!(!target.join(backup_name).join(LIBRARY).exists());
        assert_eq!(
            fingerprint(&source).unwrap(),
            fingerprint(&target.join(LIBRARY)).unwrap()
        );
    }

    #[test]
    fn resumes_after_commit_and_rename_without_overwriting_new_edits() {
        let temp = tempfile::tempdir().unwrap();
        let (config, source, target) = fixture(temp.path());
        assert!(migrate(&config, &source, &target, false, || {
            let p = plan(&config);
            let retired = source
                .parent()
                .unwrap()
                .join(format!(".motion-migrated-{}", p.backup_name));
            fs::rename(&source, retired).unwrap();
            Err("simulated exit after commit".into())
        })
        .is_err());
        let backup = target.join(plan(&config).backup_name).join(LIBRARY);
        fs::write(target.join("library/workspace.json"), b"new edit").unwrap();
        migrate(&config, &source, &target, true, || {
            panic!("must not switch twice")
        })
        .unwrap();
        assert_eq!(
            fs::read(target.join("library/workspace.json")).unwrap(),
            b"new edit"
        );
        assert_eq!(
            fs::read(backup.join("workspace.json")).unwrap(),
            b"workspace"
        );
        assert!(!pending(&config).unwrap());
    }

    #[test]
    fn refuses_an_existing_target_and_preserves_both_libraries() {
        let temp = tempfile::tempdir().unwrap();
        let (config, source, target) = fixture(temp.path());
        save_file(target.join("library/workspace.json"), b"other library").unwrap();
        assert!(migrate(&config, &source, &target, false, || panic!(
            "must not switch"
        ))
        .is_err());
        assert_eq!(
            fs::read(source.join("workspace.json")).unwrap(),
            b"workspace"
        );
        assert_eq!(
            fs::read(target.join("library/workspace.json")).unwrap(),
            b"other library"
        );
        assert!(!pending(&config).unwrap());
    }

    #[test]
    fn refuses_changed_sources_and_tampered_journal_paths() {
        let temp = tempfile::tempdir().unwrap();
        let (config, source, target) = fixture(temp.path());
        assert!(migrate(&config, &source, &target, false, || Err(
            "interrupted".into()
        ))
        .is_err());
        fs::write(source.join("workspace.json"), b"external edit").unwrap();
        assert!(migrate(&config, &source, &target, false, || panic!(
            "must not switch"
        ))
        .is_err());
        assert_eq!(
            fs::read(source.join("workspace.json")).unwrap(),
            b"external edit"
        );
        let mut p = plan(&config);
        p.backup_name = "../other-folder".into();
        save_document_durable(config.join(JOURNAL), serde_json::to_string(&p).unwrap()).unwrap();
        assert!(migrate(&config, &source, &target, true, || panic!(
            "must not switch"
        ))
        .is_err());
        assert!(source.exists());
    }

    #[test]
    fn cloud_placeholders_are_not_mistaken_for_complete_document_data() {
        let temp = tempfile::tempdir().unwrap();
        let (config, source, target) = fixture(temp.path());
        fs::write(source.join("spaces/.remote.json.icloud"), b"placeholder").unwrap();
        let result = migrate(&config, &source, &target, false, || {
            panic!("must not switch")
        });
        assert!(result.unwrap_err().contains("占位文件"));
        assert!(source.exists());
        assert!(!target.join(LIBRARY).exists());
    }

    #[test]
    fn resumes_partial_cleanup_but_never_deletes_changed_remaining_files() {
        for changed in [false, true] {
            let temp = tempfile::tempdir().unwrap();
            let (config, source, target) = fixture(temp.path());
            assert!(migrate(&config, &source, &target, false, || {
                let p = plan(&config);
                let retired = source
                    .parent()
                    .unwrap()
                    .join(format!(".motion-migrated-{}", p.backup_name));
                fs::rename(&source, &retired).unwrap();
                copy_library(&retired, &target.join(p.backup_name)).unwrap();
                fs::remove_file(retired.join("workspace.json")).unwrap();
                fs::remove_dir_all(retired.join("assets")).unwrap();
                if changed {
                    fs::write(retired.join("spaces.json"), b"external edit").unwrap();
                }
                Err("interrupted during cleanup".into())
            })
            .is_err());
            let result = migrate(&config, &source, &target, true, || {
                panic!("already switched")
            });
            assert_eq!(result.is_err(), changed);
            if changed {
                let p = plan(&config);
                let retired = source
                    .parent()
                    .unwrap()
                    .join(format!(".motion-migrated-{}", p.backup_name));
                assert_eq!(
                    fs::read(retired.join("spaces.json")).unwrap(),
                    b"external edit"
                );
            } else {
                assert!(!pending(&config).unwrap());
                assert!(!source.parent().unwrap().exists());
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn rejects_links_before_copying_or_cleaning_any_data() {
        let temp = tempfile::tempdir().unwrap();
        let (config, source, target) = fixture(temp.path());
        let outside = temp.path().join("outside.txt");
        fs::write(&outside, b"outside").unwrap();
        std::os::unix::fs::symlink(&outside, source.join("linked-file")).unwrap();
        assert!(migrate(&config, &source, &target, false, || panic!(
            "must not switch"
        ))
        .is_err());
        assert!(source.exists());
        assert_eq!(fs::read(outside).unwrap(), b"outside");
        assert!(!target.join(LIBRARY).exists());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_destination_alias_inside_the_source_library() {
        let temp = tempfile::tempdir().unwrap();
        let (config, source, target) = fixture(temp.path());
        fs::create_dir(source.join("nested")).unwrap();
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(source.join("nested"), &target).unwrap();
        assert!(migrate(&config, &source, &target, false, || panic!(
            "must not switch"
        ))
        .is_err());
        assert_eq!(
            fs::read(source.join("workspace.json")).unwrap(),
            b"workspace"
        );
        assert!(!target.join(LIBRARY).exists());
        assert!(!pending(&config).unwrap());
    }
}
