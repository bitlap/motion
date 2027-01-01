//! Tauri 插件、状态、命令和平台生命周期的统一组装入口。
#[cfg(any(target_os = "macos", target_os = "ios"))]
use crate::platform::apple::icloud;
#[cfg(all(desktop, feature = "desktop-updater", not(feature = "macos-app-store")))]
use crate::platform::desktop::update as app_update;
use crate::shared::{
    storage::{local, usage, workspace},
    sync::object_storage,
};
#[cfg(target_os = "macos")]
use crate::{platform::macos, shared::storage::extensions};

#[cfg(target_os = "android")]
#[tauri::command]
fn android_transfer_chunk(id: String, offset: usize, data: String) -> Result<(), &'static str> {
    tauri_plugin_motion_mobile::transfer::append(id, offset, &data)
}

#[cfg(desktop)]
#[tauri::command]
fn print_document(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|error| error.to_string())
}

pub(crate) fn run() {
    let builder = tauri::Builder::default();
    #[cfg(all(
        any(target_os = "macos", target_os = "windows"),
        not(feature = "macos-app-store")
    ))]
    let builder = builder.manage(crate::platform::desktop::web::Service::default());
    #[cfg(target_os = "macos")]
    let builder = builder
        .manage(macos::menu::WindowState::default())
        .manage(macos::clipboard::Service::default())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(macos::calendar::CalendarState::default())
        .menu(macos::menu::build)
        .setup(|app| {
            macos::menu::build_status_item(app.handle())?;
            let handle = app.handle().clone();
            macos::notifications::install(move |source, target| {
                if matches!(source, "calendar" | "preview") {
                    macos::calendar::open_date(&handle, target);
                } else if source == "tasks" {
                    macos::notifications::open_task(&handle, target);
                }
            });
            macos::calendar::start_clock(app.handle().clone());
            macos::clipboard::start(app.handle().clone());
            Ok(())
        })
        .on_menu_event(macos::menu::handle_event)
        .on_window_event(macos::menu::handle_window_event);

    #[cfg(all(desktop, feature = "desktop-updater", not(feature = "macos-app-store")))]
    let builder = builder
        .manage(app_update::UpdateState::default())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_motion_mobile::init());

    builder
        .manage(object_storage::StorageState::new())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            #[cfg(target_os = "android")]
            android_transfer_chunk,
            #[cfg(desktop)]
            print_document,
            #[cfg(desktop)]
            crate::platform::desktop::login::login_item,
            #[cfg(desktop)]
            crate::platform::desktop::links::open_project_url,
            #[cfg(all(desktop, feature = "desktop-updater", not(feature = "macos-app-store")))]
            app_update::check_motion_update,
            #[cfg(all(desktop, feature = "desktop-updater", not(feature = "macos-app-store")))]
            app_update::install_motion_update,
            #[cfg(all(desktop, feature = "desktop-updater", not(feature = "macos-app-store")))]
            app_update::open_motion_releases,
            #[cfg(all(
                any(target_os = "macos", target_os = "windows"),
                not(feature = "macos-app-store")
            ))]
            crate::platform::desktop::web::web_service,
            #[cfg(all(
                any(target_os = "macos", target_os = "windows"),
                not(feature = "macos-app-store")
            ))]
            crate::platform::desktop::web::web_reply,
            workspace::load_workspace,
            workspace::save_workspace,
            workspace::save_workspace_pair,
            workspace::load_spaces,
            workspace::save_spaces,
            workspace::delete_project_space,
            #[cfg(target_os = "macos")]
            macos::menu::macos_window_ready,
            #[cfg(target_os = "macos")]
            macos::menu::set_macos_language,
            #[cfg(target_os = "macos")]
            macos::menu::set_macos_menu_state,
            #[cfg(target_os = "macos")]
            macos::calendar::set_macos_calendar,
            #[cfg(target_os = "macos")]
            macos::notifications::local_notifications,
            #[cfg(target_os = "macos")]
            macos::notifications::take_task_notification,
            #[cfg(target_os = "macos")]
            macos::calendar::calendar_action,
            #[cfg(target_os = "macos")]
            macos::calendar::calendar_layout,
            #[cfg(target_os = "macos")]
            extensions::change_extension_directory,
            #[cfg(target_os = "macos")]
            extensions::extension_settings,
            #[cfg(target_os = "macos")]
            extensions::save_calendar_settings,
            #[cfg(target_os = "macos")]
            extensions::merge_extension_settings,
            #[cfg(target_os = "macos")]
            extensions::holiday_cache,
            #[cfg(target_os = "macos")]
            macos::clipboard::clipboard_configure,
            #[cfg(target_os = "macos")]
            macos::clipboard::pasteboard::clipboard_drag,
            #[cfg(target_os = "macos")]
            macos::clipboard::dispatch::clipboard_extract_text,
            #[cfg(target_os = "macos")]
            macos::clipboard::clipboard_paste_running,
            #[cfg(target_os = "macos")]
            macos::clipboard::clipboard_history,
            #[cfg(target_os = "macos")]
            macos::clipboard::clipboard_body,
            #[cfg(target_os = "macos")]
            macos::clipboard::clipboard_edit,
            #[cfg(target_os = "macos")]
            macos::clipboard::favorites::clipboard_favorites,
            #[cfg(target_os = "macos")]
            macos::clipboard::favorites::apply_favorite,
            #[cfg(target_os = "macos")]
            macos::clipboard::dispatch::clipboard_action,
            #[cfg(target_os = "macos")]
            macos::clipboard::dispatch::clipboard_access,
            #[cfg(target_os = "macos")]
            macos::clipboard::clipboard_copy,
            #[cfg(target_os = "macos")]
            macos::clipboard::clipboard_panel,
            #[cfg(target_os = "macos")]
            macos::clipboard::clipboard_ready,
            #[cfg(target_os = "macos")]
            macos::calendar::fetch_macos_holidays,
            #[cfg(target_os = "macos")]
            macos::calendar::macos_calendar_ready,
            #[cfg(target_os = "macos")]
            macos::calendar::close_macos_calendar,
            #[cfg(target_os = "macos")]
            macos::chrome::macos_close_button_center,
            #[cfg(target_os = "macos")]
            macos::menu::complete_macos_close,
            #[cfg(desktop)]
            crate::shared::storage::space_files::vault::local_backup,
            #[cfg(desktop)]
            crate::shared::storage::space_files::pick_space_files,
            #[cfg(desktop)]
            crate::shared::storage::space_files::space_file_output,
            #[cfg(target_os = "macos")]
            crate::shared::storage::space_files::search_pdf,
            #[cfg(target_os = "windows")]
            crate::shared::storage::space_files::pdf_thumbnail,
            #[cfg(desktop)]
            crate::shared::storage::space_files::save_space_backup,
            usage::storage_usage,
            usage::clear_storage_cache,
            #[cfg(not(target_os = "macos"))]
            local::load_storage_settings,
            #[cfg(target_os = "macos")]
            local::channels::load_storage_settings,
            #[cfg(target_os = "macos")]
            local::channels::save_mac_language,
            local::save_theme,
            local::change_data_directory,
            #[cfg(all(target_os = "macos", feature = "macos-app-store"))]
            local::reauthorize_data_directory,
            local::read_asset,
            local::write_asset,
            #[cfg(all(desktop, not(feature = "macos-app-store")))]
            local::download_image,
            crate::shared::storage::remote_image::fetch_document_image,
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            icloud::icloud_status,
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            icloud::icloud_sync_list,
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            icloud::icloud_sync_get,
            #[cfg(any(target_os = "macos", target_os = "ios"))]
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
            #[cfg(desktop)]
            if matches!(_event, tauri::RunEvent::Ready) {
                crate::platform::desktop::login::initialize(_app.clone());
            }
            if matches!(_event, tauri::RunEvent::Exit) {
                local::release_profile_lock();
            }
            #[cfg(target_os = "macos")]
            macos::menu::handle_run_event(_app, _event);
        });
}
