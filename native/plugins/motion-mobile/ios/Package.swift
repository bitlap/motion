// swift-tools-version:5.3
import PackageDescription

let package = Package(
    name: "tauri-plugin-motion-mobile",
    platforms: [.iOS(.v13)],
    products: [.library(name: "tauri-plugin-motion-mobile", type: .static, targets: ["MotionMobile"])],
    dependencies: [.package(name: "Tauri", path: "../.tauri/tauri-api")],
    targets: [.target(name: "MotionMobile", dependencies: [.byName(name: "Tauri")], path: "Sources")]
)
