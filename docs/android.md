# Android 安装与开发

在 [GitHub Releases](https://github.com/bitlap/motion/releases/latest) 的 Assets 中下载 `motion-版本号-android-arm64.apk` 和同名 `.apk.sha256` 校验文件。支持 ARM64 设备，最低 Android 7.0（API 24）。前端按 Chromium 111 构建，建议先更新 Android System WebView。

## 安装与升级

- 首次安装请打开 APK，按系统提示允许本次安装。正式签名版可用同一证书签名的新版 APK 覆盖升级。
- 如果已安装调试包，先分别导出每个空间的备份 ZIP 到应用外，确认可读取后再卸载调试包、安装正式版并恢复资料。两种签名无法直接覆盖，卸载会清除本地资料和同步配置。
- 1.0.6 的 APK 按原标签构建，应用内仍显示开发预览提示。发布签名和设备兼容性是两项独立检查，尚未完成真机验收。

在同时保存 APK 与校验文件的目录运行以下命令。验签需要 [Android SDK Build Tools](https://developer.android.com/tools/apksigner)。

```sh
shasum -a 256 -c motion-1.0.6-android-arm64.apk.sha256
apksigner verify --verbose --print-certs motion-1.0.6-android-arm64.apk
```

包名为 `org.bitlap.motion`。请核对签名证书的 SHA-256 指纹（与每版文件摘要不同）。

```text
89128bff843f164fecdd19f00d5cc28fb57d7efd6fc7f1d70c254045d4251142
```

## 构建

参考 [Tauri Android 环境配置](https://v2.tauri.app/start/prerequisites/) 安装 Android Studio、SDK Command-line Tools、Platform Tools、JDK 21、Node.js 24 和 Rust stable。使用 Android Studio 的 SDK Manager 或 `sdkmanager` 安装依赖。当前 Tauri CLI 生成的主工程使用 API 37，原生插件使用 API 36。

以下命令在仓库根目录执行，示例路径适用于 macOS。Linux 通常使用 `$HOME/Android/Sdk`，Windows 通常使用 `%LOCALAPPDATA%\Android\Sdk`。请按本机配置设置 `JAVA_HOME` 与 `ANDROID_HOME`。

```sh
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"
sdkmanager "platform-tools" "platforms;android-37.0" "platforms;android-36" "build-tools;36.0.0" "build-tools;37.0.0" "ndk;27.3.13750724"
export NDK_HOME="$ANDROID_HOME/ndk/27.3.13750724"
rustup target add aarch64-linux-android
npm ci
npm run android:init
npm run android:build -- --debug --apk --target aarch64
```

安装包在 `native/gen/android/app/build/outputs/apk/` 下。首次运行、移动仓库、更新 Node 路径或 Tauri CLI 后，请重新运行 `npm run android:init`。脚本会生成 Android Studio 工程、设置图标并关闭 Android 自动云备份。请将持久修改放在插件源码、Tauri 配置和初始化脚本中。

连接开启 USB 调试的设备，运行 `adb devices` 确认已授权，再运行 `npm run android:dev`。前端支持热更新。x86_64 模拟器需要额外安装 `rustup target add x86_64-linux-android`。仅检查前端可执行 `npm run build:android`，输出目录为 `dist-android/`。

运行 `npm run android:build -- --apk --target aarch64` 可生成未签名的 ARM64 Release 包。Android 发布构建按体积优化 Rust 代码并去除符号。APK 内的原生库使用压缩存储，安装时系统会在设备上解压，因此下载大小与安装占用不同。

## GitHub Actions

推送版本标签后，发布工作流会构建、签名并把 APK 及其校验文件追加到同一 GitHub Release。签名与其他平台独立，所需环境配置见[发布指南](releases.md#android-签名)。

[Android APK 工作流](https://github.com/bitlap/motion/actions/workflows/android.yml) 也支持手动运行。留空 `source_tag` 默认构建调试包，勾选 `release_build` 可试打所选分支的未签名 Release 包。填写已有标签（例如 `v1.0.6`）会检出该标签，生成未签名的 Release 包，供维护者核对提交后补发。手动构建的中间产物保留 7 天，不自动发布。

维护者可用 `python3 -I scripts/sign-android.py 输入.apk 输出目录 v1.0.6` 签名。需事先设置 `ANDROID_BUILD_TOOLS`、`ANDROID_KEYSTORE_PATH` 和 `ANDROID_KEYSTORE_PASSWORD`。只上传签名脚本生成的 APK 和校验文件。严禁将口令、私钥或密钥库提交到仓库。

## 真机验证

1. 新建文档，输入中文，切换横竖屏，检查键盘、手势区和状态栏是否遮挡光标。打开设置和二级弹窗，用系统返回键逐层关闭。
2. 插入图片，编辑表格，双指缩放画板。切到后台再返回，重启后确认内容和附件仍可打开。
3. 导出 Markdown、CSV、原图和备份 ZIP，检查系统文件选择器的保存与取消。通过系统打印面板选择「另存为 PDF」，核对分页和图片。
4. 将备份导入独立测试空间。可使用独立测试前缀验证 COS 或 S3 上传和跨端拉取，核对附件内容。Android 不提供 iCloud、桌面更新器或自定义资料目录。

移动端单次二进制上传或导出限制为 256 MiB。大文件分块传给原生端后仍需在内存中组装。切换到后台会尝试保存当前修改，完整同步请在前台等待结束。
