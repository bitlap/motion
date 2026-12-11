//! Motion 桌面后端。模块实现保持私有，对外仅暴露应用启动入口。
mod app;
mod app_update;
mod platform;
mod storage;
mod sync;

pub fn run() {
    app::run();
}
