//! 工作区 IPC 命令；通过共享写锁协调资料库访问和并发快照检查。
use super::{
    files::{load_document, save_document},
    local,
    workspace_store::{
        recover_workspace_move, save_workspace_pair_to_disk, workspace_path, WorkspaceWrite,
    },
    SAVE_LOCK,
};
use std::fs;
use tauri::AppHandle;

#[tauri::command]
pub(crate) fn save_workspace_pair(
    app: AppHandle,
    updates: [WorkspaceWrite; 2],
) -> Result<(), String> {
    let _guard = SAVE_LOCK.lock().map_err(|error| error.to_string())?;
    save_workspace_pair_to_disk(&local::library(&app)?, updates)
}

#[tauri::command]
pub(crate) fn load_workspace(
    app: AppHandle,
    space_id: Option<String>,
) -> Result<Option<String>, String> {
    let _guard = SAVE_LOCK.lock().map_err(|error| error.to_string())?;
    let root = local::library(&app)?;
    recover_workspace_move(&root)?;
    load_document(workspace_path(&root, space_id.as_deref())?)
}

#[tauri::command]
pub(crate) fn save_workspace(
    app: AppHandle,
    space_id: Option<String>,
    contents: String,
    expected: Option<String>,
) -> Result<(), String> {
    let _guard = SAVE_LOCK.lock().map_err(|error| error.to_string())?;
    let root = local::library(&app)?;
    recover_workspace_move(&root)?;
    let path = workspace_path(&root, space_id.as_deref())?;
    // 在同一写锁内比较旧快照与提交新值，避免检查后又被本进程的其他保存覆盖。
    // 比较解析后的 JSON 值，忽略无关的空白和键排列差异。
    if let Some(expected) = expected {
        let current = load_document(path.clone())?.ok_or("找不到项目空间")?;
        let parse = |value: &str| {
            serde_json::from_str::<serde_json::Value>(value).map_err(|error| error.to_string())
        };
        if parse(&current)? != parse(&expected)? {
            return Err("项目空间已被其他窗口修改，请重新打开后重试".into());
        }
    }
    save_document(path, contents)
}

#[tauri::command]
pub(crate) fn load_spaces(app: AppHandle) -> Result<Option<String>, String> {
    let _guard = SAVE_LOCK.lock().map_err(|error| error.to_string())?;
    load_document(local::library(&app)?.join("spaces.json"))
}

#[tauri::command]
pub(crate) fn save_spaces(
    app: AppHandle,
    previous: Option<String>,
    contents: String,
) -> Result<bool, String> {
    let _guard = SAVE_LOCK.lock().map_err(|error| error.to_string())?;
    let path = local::library(&app)?.join("spaces.json");
    if load_document(path.clone())? != previous {
        return Ok(false);
    }
    save_document(path, contents)?;
    Ok(true)
}

#[tauri::command]
pub(crate) fn delete_project_space(
    app: AppHandle,
    space_id: String,
    previous: Option<String>,
    workspace: String,
    contents: String,
) -> Result<bool, String> {
    if space_id == "default" {
        return Err("默认空间无法删除".into());
    }
    let _guard = SAVE_LOCK.lock().map_err(|error| error.to_string())?;
    let root = local::library(&app)?;
    recover_workspace_move(&root)?;
    let catalog = root.join("spaces.json");
    let path = workspace_path(&root, Some(&space_id))?;
    // 整体删除本地空间；提交前再次比较目录和工作区，防止确认后误删并发新增的内容。
    if load_document(catalog.clone())? != previous
        || load_document(path.clone())?.as_deref() != Some(workspace.as_str())
    {
        return Ok(false);
    }
    save_document(catalog, contents)?;
    // 清理中断时，以已经提交的空间目录为准。
    let _ = fs::remove_file(path);
    Ok(true)
}
