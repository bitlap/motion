fn main() {
    if std::env::var_os("CARGO_FEATURE_MACOS_APP_STORE").is_some() {
        assert_eq!(
            std::env::var("CARGO_CFG_TARGET_OS").as_deref(),
            Ok("macos"),
            "macos-app-store 仅用于 macOS"
        );
    }
    tauri_build::build();
}
