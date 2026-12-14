fn main() {
    tauri_plugin::Builder::new(&[
        "share_file",
        "print_document",
        "open_url",
        "finish_save",
        "register_listener",
        "remove_listener",
        "safe_area",
        "set_theme",
    ])
    .ios_path("ios")
    .android_path("android")
    .build();
}
