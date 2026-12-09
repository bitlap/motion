#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app_update;
mod local_storage;
#[cfg(target_os = "macos")]
mod icloud;
#[cfg(target_os = "macos")]
mod macos_chrome;
#[cfg(target_os = "macos")]
mod macos_menu;
mod object_storage;
mod s3;

use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::AppHandle;

static SAVE_LOCK: Mutex<()> = Mutex::new(());

fn workspace_path(root: &Path, space_id: Option<&str>) -> Result<PathBuf, String> {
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

fn load_document(path: PathBuf) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(contents) => Ok(Some(contents)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn save_document(destination: PathBuf, contents: String) -> Result<(), String> {
    save_file(destination, contents.as_bytes())
}

fn save_file(destination: PathBuf, contents: &[u8]) -> Result<(), String> {
    let directory = destination
        .parent()
        .ok_or_else(|| "Workspace path has no parent".to_owned())?;
    let pending = destination.with_extension(format!("{}.pending", std::process::id()));
    fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    fs::write(&pending, contents).map_err(|error| error.to_string())?;
    fs::rename(pending, destination).map_err(|error| error.to_string())
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceWrite {
    space_id: String,
    previous: String,
    contents: String,
}

fn workspace_journal(root: &Path) -> PathBuf {
    root.join("workspace-move.json")
}

// Each rename replaces one workspace. Replay the journal before serving the next load or save.
fn recover_workspace_move(root: &Path) -> Result<(), String> {
    let journal = workspace_journal(root);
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

#[tauri::command]
fn save_workspace_pair(app: AppHandle, updates: [WorkspaceWrite; 2]) -> Result<(), String> {
    let _guard = SAVE_LOCK.lock().map_err(|error| error.to_string())?;
    save_workspace_pair_to_disk(&local_storage::library(&app)?, updates)
}

fn save_workspace_pair_to_disk(root: &Path, updates: [WorkspaceWrite; 2]) -> Result<(), String> {
    recover_workspace_move(root)?;
    if updates[0].space_id == updates[1].space_id {
        return Err("请选择不同的项目空间".into());
    }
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
    save_document(
        workspace_journal(root),
        serde_json::to_string(&updates).map_err(|error| error.to_string())?,
    )?;
    recover_workspace_move(root)
}

#[tauri::command]
fn load_workspace(app: AppHandle, space_id: Option<String>) -> Result<Option<String>, String> {
    let _guard = SAVE_LOCK.lock().map_err(|error| error.to_string())?;
    let root = local_storage::library(&app)?;
    recover_workspace_move(&root)?;
    load_document(workspace_path(&root, space_id.as_deref())?)
}

#[tauri::command]
fn save_workspace(
    app: AppHandle,
    space_id: Option<String>,
    contents: String,
    expected: Option<String>,
) -> Result<(), String> {
    let _guard = SAVE_LOCK.lock().map_err(|error| error.to_string())?;
    let root = local_storage::library(&app)?;
    recover_workspace_move(&root)?;
    let path = workspace_path(&root, space_id.as_deref())?;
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
fn load_spaces(app: AppHandle) -> Result<Option<String>, String> {
    let _guard = SAVE_LOCK.lock().map_err(|error| error.to_string())?;
    load_document(local_storage::library(&app)?.join("spaces.json"))
}

#[tauri::command]
fn save_spaces(app: AppHandle, previous: Option<String>, contents: String) -> Result<bool, String> {
    let _guard = SAVE_LOCK.lock().map_err(|error| error.to_string())?;
    let path = local_storage::library(&app)?.join("spaces.json");
    if load_document(path.clone())? != previous {
        return Ok(false);
    }
    save_document(path, contents)?;
    Ok(true)
}

#[tauri::command]
fn delete_empty_space(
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
    let root = local_storage::library(&app)?;
    recover_workspace_move(&root)?;
    let catalog = root.join("spaces.json");
    let path = workspace_path(&root, Some(&space_id))?;
    // The frontend has checked this snapshot. Compare both files before committing the removal.
    if load_document(catalog.clone())? != previous
        || load_document(path.clone())?.as_deref() != Some(workspace.as_str())
    {
        return Ok(false);
    }
    save_document(catalog, contents)?;
    // The catalog is authoritative if cleanup is interrupted.
    let _ = fs::remove_file(path);
    Ok(true)
}

#[tauri::command]
fn print_document(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|error| error.to_string())
}

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder
        .manage(macos_menu::WindowState::default())
        .menu(macos_menu::build)
        .setup(|app| {
            macos_menu::build_status_item(app.handle())?;
            Ok(())
        })
        .on_menu_event(macos_menu::handle_event)
        .on_window_event(macos_menu::handle_window_event);

    builder
        .manage(app_update::UpdateState::default())
        .manage(object_storage::StorageState::new())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            print_document,
            app_update::check_motion_update,
            app_update::install_motion_update,
            app_update::open_motion_releases,
            load_workspace,
            save_workspace,
            save_workspace_pair,
            load_spaces,
            save_spaces,
            delete_empty_space,
            #[cfg(target_os = "macos")]
            macos_menu::macos_window_ready,
            #[cfg(target_os = "macos")]
            macos_chrome::macos_close_button_center,
            #[cfg(target_os = "macos")]
            macos_menu::about_details,
            #[cfg(target_os = "macos")]
            macos_menu::complete_macos_close,
            local_storage::load_storage_settings,
            local_storage::save_theme,
            local_storage::change_data_directory,
            local_storage::read_asset,
            local_storage::write_asset,
            #[cfg(target_os = "macos")]
            icloud::icloud_status,
            #[cfg(target_os = "macos")]
            icloud::icloud_sync_list,
            #[cfg(target_os = "macos")]
            icloud::icloud_sync_get,
            #[cfg(target_os = "macos")]
            icloud::icloud_sync_put,
            object_storage::storage_connections,
            object_storage::storage_check_config,
            object_storage::storage_reveal_secrets,
            object_storage::storage_save_config,
            object_storage::storage_disconnect,
            object_storage::storage_sync_list,
            object_storage::storage_sync_has_asset,
            object_storage::storage_sync_get,
            object_storage::storage_sync_put
        ])
        .build(tauri::generate_context!())
        .expect("Motion failed to launch")
        .run(|_app, _event| {
            if matches!(_event, tauri::RunEvent::Exit) {
                local_storage::release_profile_lock();
            }
            #[cfg(target_os = "macos")]
            macos_menu::handle_run_event(_app, _event);
        });
}

#[cfg(test)]
mod workspace_move_tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn saves_both_workspaces_and_recovers_an_interrupted_move() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!(
            "motion-workspace-move-{}-{stamp}",
            std::process::id()
        ));
        let source = workspace_path(&root, Some("default")).unwrap();
        let target = workspace_path(&root, Some("target")).unwrap();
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
        assert!(save_workspace_pair_to_disk(&root, updates()).is_err());
        assert_eq!(
            load_document(source.clone()).unwrap().unwrap(),
            r#"["page"]"#
        );
        assert_eq!(
            load_document(target.clone()).unwrap().unwrap(),
            r#"["concurrent edit"]"#
        );
        assert!(!workspace_journal(&root).exists());

        save_document(target.clone(), "[]".into()).unwrap();
        save_workspace_pair_to_disk(&root, updates()).unwrap();
        assert_eq!(load_document(source.clone()).unwrap().unwrap(), "[]");
        assert_eq!(
            load_document(target.clone()).unwrap().unwrap(),
            r#"["page"]"#
        );

        save_document(source.clone(), r#"["page"]"#.into()).unwrap();
        save_document(
            workspace_journal(&root),
            serde_json::to_string(&updates()).unwrap(),
        )
        .unwrap();
        recover_workspace_move(&root).unwrap();
        assert_eq!(load_document(source).unwrap().unwrap(), "[]");
        assert_eq!(load_document(target).unwrap().unwrap(), r#"["page"]"#);
        assert!(!workspace_journal(&root).exists());
        fs::remove_dir_all(root).unwrap();
    }
}
