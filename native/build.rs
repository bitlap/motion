fn main() {
    if std::env::var_os("CARGO_FEATURE_MACOS_APP_STORE").is_some() {
        assert_eq!(
            std::env::var("CARGO_CFG_TARGET_OS").as_deref(),
            Ok("macos"),
            "macos-app-store 仅用于 macOS"
        );
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let source = "src/platform/macos/notifications/center.m";
        println!("cargo:rerun-if-changed={source}");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
        cc::Build::new()
            .file(source)
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("motion_notifications");
    }
    tauri_build::build();
}
