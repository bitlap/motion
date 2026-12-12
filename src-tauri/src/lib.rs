//! Motion 原生后端。模块实现保持私有，对外仅暴露应用启动入口。
mod app;
mod platform;
mod shared;

#[cfg_attr(target_os = "android", tauri::mobile_entry_point)]
pub fn run() {
    app::run();
}
