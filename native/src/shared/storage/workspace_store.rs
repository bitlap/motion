//! 工作区路径、快照校验和跨空间事务恢复；不依赖 Tauri 或资料库配置。
use super::files::{load_document, save_document};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceWrite {
    space_id: String,
    previous: String,
    contents: String,
}

pub(super) fn workspace_path(root: &Path, space_id: Option<&str>) -> Result<PathBuf, String> {
    match space_id {
        None | Some("default") => Ok(root.join("workspace.json")),
        Some(id)
            if !id.is_empty()
                && id.len() <= 64
                && id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') =>
        {
            Ok(root.join("spaces").join(format!("{id}.json")))
        }
        _ => Err("Invalid project space ID".into()),
    }
}

fn workspace_journal(root: &Path) -> PathBuf {
    root.join("workspace-move.json")
}

// 单次重命名只替换一个工作区；读写前重放日志，恢复跨工作区移动。
pub(super) fn recover_workspace_move(root: &Path) -> Result<(), String> {
    let journal = workspace_journal(root);
    // 日志保存两侧的最终值，可以重复覆盖重放；两份内容都写完后才移除日志。
    if let Some(contents) = load_document(journal.clone())? {
        let updates: [WorkspaceWrite; 2] =
            serde_json::from_str(&contents).map_err(|error| error.to_string())?;
        for update in updates {
            save_document(
                workspace_path(root, Some(&update.space_id))?,
                update.contents,
            )?;
        }
        fs::remove_file(journal).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn save_workspace_pair_to_disk(
    root: &Path,
    updates: [WorkspaceWrite; 2],
) -> Result<(), String> {
    recover_workspace_move(root)?;
    if updates[0].space_id == updates[1].space_id {
        return Err("请选择不同的项目空间".into());
    }
    // 先检查两侧旧快照及新 JSON，任意一侧冲突都不写日志、不改变任何工作区。
    for update in &updates {
        let path = workspace_path(root, Some(&update.space_id))?;
        let current = load_document(path)?.ok_or("找不到项目空间")?;
        let current: serde_json::Value =
            serde_json::from_str(&current).map_err(|error| error.to_string())?;
        let expected: serde_json::Value =
            serde_json::from_str(&update.previous).map_err(|error| error.to_string())?;
        if current != expected {
            return Err("项目空间已被其他窗口修改，请重新打开后再移动".into());
        }
        serde_json::from_str::<serde_json::Value>(&update.contents)
            .map_err(|error| error.to_string())?;
    }
    // 先提交恢复日志再修改两侧文件；中途失败时由后续读写继续重放。
    save_document(
        workspace_journal(root),
        serde_json::to_string(&updates).map_err(|error| error.to_string())?,
    )?;
    recover_workspace_move(root)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_both_workspaces_and_recovers_an_interrupted_move() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let source = workspace_path(root, Some("default")).unwrap();
        let target = workspace_path(root, Some("target")).unwrap();
        save_document(source.clone(), r#"["page"]"#.into()).unwrap();
        save_document(target.clone(), "[]".into()).unwrap();

        let updates = || {
            [
                WorkspaceWrite {
                    space_id: "target".into(),
                    previous: "[]".into(),
                    contents: r#"["page"]"#.into(),
                },
                WorkspaceWrite {
                    space_id: "default".into(),
                    previous: r#"["page"]"#.into(),
                    contents: "[]".into(),
                },
            ]
        };

        save_document(target.clone(), r#"["concurrent edit"]"#.into()).unwrap();
        assert!(save_workspace_pair_to_disk(root, updates()).is_err());
        assert_eq!(
            load_document(source.clone()).unwrap().unwrap(),
            r#"["page"]"#
        );
        assert_eq!(
            load_document(target.clone()).unwrap().unwrap(),
            r#"["concurrent edit"]"#
        );
        assert!(!workspace_journal(root).exists());

        save_document(target.clone(), "[]".into()).unwrap();
        save_workspace_pair_to_disk(root, updates()).unwrap();
        assert_eq!(load_document(source.clone()).unwrap().unwrap(), "[]");
        assert_eq!(
            load_document(target.clone()).unwrap().unwrap(),
            r#"["page"]"#
        );

        save_document(source.clone(), r#"["page"]"#.into()).unwrap();
        save_document(
            workspace_journal(root),
            serde_json::to_string(&updates()).unwrap(),
        )
        .unwrap();
        recover_workspace_move(root).unwrap();
        assert_eq!(load_document(source).unwrap().unwrap(), "[]");
        assert_eq!(load_document(target).unwrap().unwrap(), r#"["page"]"#);
        assert!(!workspace_journal(root).exists());
    }
}
