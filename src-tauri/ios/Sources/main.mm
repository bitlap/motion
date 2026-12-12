// Tauri 移动 C 入口由 Rust 导出，包含 panic 边界。
extern "C" void start_app();
int main(int argc, char *argv[]) {
    start_app();
    return 0;
}
