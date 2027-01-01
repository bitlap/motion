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
        let clipboard = "src/platform/macos/clipboard/system.m";
        let files = "src/platform/macos/clipboard/files.m";
        println!("cargo:rerun-if-changed={files}");
        println!("cargo:rerun-if-changed={clipboard}");
        for name in ["ApplicationServices", "Carbon", "Vision", "ImageIO"] {
            println!("cargo:rustc-link-lib=framework={name}");
        }
        let mut build = cc::Build::new();
        if std::env::var_os("CARGO_FEATURE_MACOS_APP_STORE").is_none() {
            build.define("MOTION_DIRECT_PASTE", None);
        }
        build
            .file(clipboard)
            .file(files)
            .file(source)
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("motion_notifications");
    }
    tauri_build::build();
}
