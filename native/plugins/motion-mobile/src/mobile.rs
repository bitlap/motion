//! 移动端导出、打印和外部链接。所有文件由应用创建，不接收任意磁盘路径。
use serde::{Deserialize, Serialize};
use tauri::{
    ipc::Request,
    plugin::{Builder, PluginHandle, TauriPlugin},
    AppHandle, Manager, Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_motion_mobile);
struct Mobile<R: Runtime>(PluginHandle<R>);

#[derive(Serialize, Deserialize)]
struct ShareResult {
    shared: bool,
}

#[tauri::command]
async fn share_file<R: Runtime>(
    app: AppHandle<R>,
    request: Request<'_>,
) -> Result<ShareResult, String> {
    let filename = request
        .headers()
        .get("x-motion-filename")
        .and_then(|value| value.to_str().ok())
        .ok_or("导出文件名无效")?;
    let filename = percent_encoding::percent_decode_str(filename)
        .decode_utf8()
        .map_err(|_| "导出文件名无效")?
        .into_owned();
    if filename.is_empty()
        || filename.len() > 240
        || filename.contains(['/', '\\', '\0'])
        || matches!(filename.as_str(), "." | "..")
    {
        return Err("导出文件名无效".into());
    }
    #[cfg(target_os = "android")]
    let bytes = crate::transfer::receive(request.body())?;
    #[cfg(target_os = "ios")]
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("导出文件数据无效".into());
    };
    if bytes.len() > 256 * 1024 * 1024 {
        return Err("导出文件超过大小限制".into());
    }
    #[cfg(target_os = "ios")]
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
        let directory = tempfile::Builder::new()
            .prefix("motion-share-")
            .tempdir_in(cache)
            .map_err(|e| e.to_string())?;
        let path = directory.path().join(filename);
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        // 原生端在分享或写入结束后响应，临时目录在此之前一直有效。
        app.state::<Mobile<R>>()
            .0
            .run_mobile_plugin("shareFile", serde_json::json!({"path": path}))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn print_document<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Mobile<R>>()
            .0
            .run_mobile_plugin("printDocument", ())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_url<R: Runtime>(app: AppHandle<R>, url: String) -> Result<(), String> {
    // 外部浏览器只允许访问项目公开页面，避免任意 URL scheme 调用。
    if url != "https://github.com/bitlap" && !url.starts_with("https://github.com/bitlap/") {
        return Err("外部链接不在允许范围内".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Mobile<R>>()
            .0
            .run_mobile_plugin("openURL", serde_json::json!({"url":url}))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn finish_save<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Mobile<R>>()
            .0
            .run_mobile_plugin("finishSave", ())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("motion-mobile")
        .invoke_handler(tauri::generate_handler![
            share_file,
            print_document,
            open_url,
            finish_save
        ])
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            app.manage(Mobile(api.register_android_plugin(
                "org.bitlap.motion.mobile",
                "MotionMobilePlugin",
            )?));
            #[cfg(target_os = "ios")]
            app.manage(Mobile(api.register_ios_plugin(init_plugin_motion_mobile)?));
            Ok(())
        })
        .build()
}

/// iOS 通过元数据查询发现尚未下载的云文件，不能仅遍历本地目录。
#[cfg(target_os = "ios")]
pub async fn cloud_heads<R: Runtime>(
    app: AppHandle<R>,
    root: std::path::PathBuf,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Mobile<R>>()
            .0
            .run_mobile_plugin("cloudHeads", serde_json::json!({"root": root}))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
