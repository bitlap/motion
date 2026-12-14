# Android 开发预览

Motion 的 Android 客户端使用 Tauri、系统 WebView 和 Kotlin 插件。当前先支持 ARM64 调试包，沿用桌面版本号，尚未分发正式签名 APK。最低安装版本为 Android 7.0（API 24），前端按 Chromium 111 构建，请先更新设备的 Android System WebView。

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

## GitHub Actions

在 [Android debug APK](https://github.com/bitlap/motion/actions/workflows/android.yml) 中点击 **Run workflow**，选择目标分支或标签。下载时请先登录 GitHub，打开成功的运行记录，在 **Artifacts** 中下载并解压 `Motion-android-arm64-debug`。工作流运行移动端检查、构建 ARM64 APK、检查签名和原生库，将结果作为 Artifact 保留 7 天。不会创建 Release 或上传到应用商店。

每台机器或临时 CI 环境的调试签名可能不同。安装更新前请先将备份 ZIP 保存到应用外。Android 要求覆盖安装使用相同签名，卸载应用或清除数据会删除应用私有资料和同步配置。

## 真机验证

1. 新建文档，输入中文，切换横竖屏，检查键盘、手势区和状态栏是否遮挡光标。打开设置和二级弹窗，用系统返回键逐层关闭。
2. 插入图片，编辑表格，双指缩放画板。切到后台再返回，重启后确认内容和附件仍可打开。
3. 导出 Markdown、CSV、原图和备份 ZIP，检查系统文件选择器的保存与取消。通过系统打印面板选择「另存为 PDF」，核对分页和图片。
4. 将备份导入独立测试空间。可使用独立测试前缀验证 COS 或 S3 上传和跨端拉取，核对附件内容。Android 不提供 iCloud、桌面更新器或自定义资料目录。

移动端单次二进制上传或导出限制为 256 MiB。大文件分块传给原生端后仍需在内存中组装。切换到后台会尝试保存当前修改，完整同步请在前台等待结束。
