/// 保留 Tauri 的 iOS C 入口和 panic 边界，但不安装有递归风险的 stdout 重定向。
/// Xcode/XCTest 已接管日志；参见 https://github.com/tauri-apps/tauri/issues/16482。
#[cfg(target_os = "ios")]
#[unsafe(no_mangle)]
pub extern "C" fn start_app() {
    if std::panic::catch_unwind(crate::run).is_err() {
        std::process::abort();
    }
}
