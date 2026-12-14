//! 桌面与移动端共用的本地资料库、同步协议和 IPC 业务实现。
pub(crate) mod storage;
pub(crate) mod sync;

// Android 从分块缓存中取出整份数据，其他平台直接借用 Tauri 的二进制请求体。
fn binary_body(body: &tauri::ipc::InvokeBody) -> Result<std::borrow::Cow<'_, [u8]>, String> {
    #[cfg(target_os = "android")]
    return tauri_plugin_motion_mobile::transfer::receive(body).map(std::borrow::Cow::Owned);
    #[cfg(not(target_os = "android"))]
    match body {
        tauri::ipc::InvokeBody::Raw(bytes) => Ok(std::borrow::Cow::Borrowed(bytes)),
        _ => Err("二进制数据无效".into()),
    }
}
