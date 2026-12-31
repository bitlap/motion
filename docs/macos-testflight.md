# macOS TestFlight 与商店沙盒

macOS 提供两个原生分发渠道，共用编辑器、资料格式与同步协议：

| 渠道 | 安装与更新 | 签名与资料 |
| --- | --- | --- |
| GitHub DMG | Intel / Apple Silicon 独立安装包；应用内检查更新 | Developer ID、Apple 公证；现有桌面资料路径 |
| TestFlight / App Store | Universal 包覆盖两种架构；由 Apple 管理更新 | Apple Distribution 或 Mac App Distribution、Mac Installer Distribution、商店描述文件和 App Sandbox |

商店渠道自 1.0.4 起通过版本标签构建并上传，安装需等待 Apple 处理及测试组分发；应用最低运行版本为 macOS 13.3，以 `native/tauri.appstore.conf.json` 为准。上传成功不代表 Apple 已处理完毕，也不自动提交 App Store 审核或发布正式版本。GitHub Release 提供 DMG 和 Windows 安装包；iOS IPA 保存到 iOS TestFlight 工作流的 Actions 产物，商店 `.pkg` 仅作为上传中间产物，不作为普通本机安装包发布。

商店版应用名称与 iOS 的 App Store Connect 本地化一致：简体中文为「Motion - 本地优先的开源知识工作台」，英文为「Motion - Knowledge Workspace」。`Info.appstore.plist` 设置英文回退名称，`native/resources/macos-store/` 中的 `InfoPlist.strings` 按系统语言本地化；`CFBundleName` 与 `CFBundleDisplayName` 均使用完整名称，避免仅用「Motion」触发 Apple 名称占用错误 90129。包文件仍为 `Motion.app`。

## 本机资料与权限

macOS 与 iOS 共用 App Store Connect 应用记录。商店和 TestFlight 使用 Motion 官网的[简体中文隐私政策](https://bitlap.org/motion/privacy/)和[英文隐私政策](https://bitlap.org/motion/privacy/en.html)。

正式签名的 DMG 默认使用 `~/Documents/Motion`。商店版默认使用 App Group 的 `motion/library`。两者仍通过 `containerURLForSecurityApplicationGroupIdentifier` 解析同一容器，用于旧库迁移、资料库位置与显示偏好共享、跨渠道排他锁。两个发布脚本申请相同的 `com.apple.security.application-groups` 权限，不在公开配置中保存实际团队值，也不拼接另一渠道的沙盒路径。见 [Apple App Groups 说明](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.application-groups)。

配置和安全作用域书签各自保存在原渠道位置。直装版升级时复制旧默认库至文稿，原库保留。首次打开新版后在 App Group 的 `motion/channels.json` 登记目录、主题与语言。启动时可直接接入已有库，商店版访问外部目录须通过系统面板授权。遇到不同位置由用户选择，不会合并或覆盖资料。详见[本地资料与备份](usage.md#本地资料与备份)。

可在「设置 → 存储和备份 → 数据目录」选择其他资料目录。系统文件夹选择面板授予访问权，手动迁移时应用先复制或核对完整资料库，再保存安全作用域书签并切换配置；原目录保留。重启时恢复书签并持有访问权，退出时释放。书签保存在沙盒配置目录，不进入备份或同步。移动目录后跟随系统书签并在确认资料库存在后更新配置，不会创建空资料库。授权失效时可在启动错误页点击“重新授权资料目录”，只接受原目录，不覆盖文档；卸载应用可能丢失沙盒配置及访问授权。

导入、导出和图片下载使用系统文件面板授权的路径。商店版只申请共享 App Group、沙盒、网络客户端、用户选择文件读写、安全作用域书签、打印和现有 iCloud 容器权限，不申请完整磁盘或网络服务端权限。iCloud 登录、云盘开关和同步冲突规则与其他 Apple 平台一致。

## Apple 端准备

在现有 Motion App Store Connect 应用中添加原生 macOS 平台，保持同一 Bundle ID；iOS 应用可在 Mac 兼容运行不等于原生 macOS 构建。沿用应用已有的内部测试组和成员，通过组的“所有构建”访问设置分发，无需复制测试者账号。

Apple Distribution 可复用现有证书和私钥；安装包仍需单独的 Mac Installer Distribution 证书。应用内必须嵌入匹配 Bundle ID 和分发证书的 Mac App Store Connect 描述文件，允许使用生产 iCloud 容器；Developer ID 描述文件不能用于 TestFlight。macOS 描述文件不保证包含 iOS 的 `beta-reports-active` 字段，不能用它判断是否可用于 macOS TestFlight。团队、证书名称和私钥只进入临时签名配置，不写入 README 或公开配置。

## GitHub Actions

PR 和主分支 CI 不构建商店 Universal 包，只保留配置与平台隔离测试。推送统一 `vX.Y.Z` 标签后，`macos-testflight.yml` 独立签名、打包并上传；不再由统一发布工作流调用，也不阻塞桌面或 iOS 发布。不能通过手动任务、分支推送或带平台后缀的标签触发上传。

在仅允许版本标签的 `macos-testflight` Environment 配置：

| Secret | 内容 |
| --- | --- |
| `MACOS_STORE_CERTIFICATE_BASE64` | 应用分发证书及私钥的 P12，Base64 |
| `MACOS_STORE_INSTALLER_CERTIFICATE_BASE64` | Mac Installer Distribution 证书及私钥的 P12，Base64 |
| `MACOS_STORE_CERTIFICATE_PASSWORD` | 上述两个 P12 的密码 |
| `MACOS_STORE_PROVISIONING_PROFILE_BASE64` | Mac App Store Connect 描述文件，Base64 |
| `ASC_KEY_ID`、`ASC_ISSUER_ID`、`ASC_PRIVATE_KEY` | 复用现有团队 App Store Connect API 密钥 |

两个 P12 使用同一导出密码，并应先确认能被 macOS `security import` 读取。iCloud 描述文件可以允许多个环境或通配服务，但应用实际签入的权限只包含 `Production` 和 `CloudDocuments`。

嵌入应用的公开描述文件必须允许普通用户读取（`644`）；私钥、P12 和临时配置仍使用 `600`。生成安装包前检查应用内的文件与目录权限，避免安装器以 root 安装后触发 Apple 错误 90255。

签名前检查描述文件、证书匹配、有效期、iCloud 权限和 macOS 平台记录。构建后校验签名、权限、版本、构建号和双架构，使用 Mac Installer Distribution 生成 `.pkg`，再上传 ASC。营销版本读取统一版本，构建号使用独立 macOS TestFlight 工作流的计数器，从 `1000.0.1` 号段开始，生成规则见[发布说明](releases.md)。不同平台独立计数，重跑同一次任务不会改号，若 Apple 已接收构建，不应重复上传。

上传受理后立即结束，不等待 Apple 处理或 TestFlight 可用状态。签名和上传失败会停止该次发布，临时钥匙串、API 私钥和签名配置始终清理。不要将私钥、P12、描述文件或完整工具响应作为公共 artifact 上传。

## 本机检查

先按[开发指南](development.md#环境与运行)安装项目依赖；签名打包与上传还需完整 Xcode 及其命令行工具。Universal 构建需要两个 Rust 目标：

```sh
rustup target add --toolchain stable aarch64-apple-darwin x86_64-apple-darwin
npm run build:macos-store
cargo check --locked --manifest-path native/Cargo.toml --no-default-features --features macos-app-store
node --test scripts/macos-store-config.test.mjs scripts/mobile-platform.test.mjs
npm run desktop -- build --debug --no-sign --target universal-apple-darwin --config native/tauri.appstore.conf.json -- --no-default-features --locked
```

`MOTION_DEV_PROFILE_DIR` 不适用于商店构建；即使使用 `--no-sign`，也不要将其当作普通桌面调试构建或沙盒验证。

Universal 构建需要安装 `aarch64-apple-darwin` 和 `x86_64-apple-darwin` 两个 Rust 目标。普通 CI 不编译完整商店应用；Universal 编译与签名验证在 tag 发布中执行，TestFlight 安装验证仍需单独完成。

参考：[Tauri App Store 分发](https://v2.tauri.app/distribute/app-store/)、[Apple 证书类型](https://developer.apple.com/help/account/certificates/certificates-overview/)、[App Sandbox 文件访问](https://developer.apple.com/documentation/security/accessing-files-from-the-macos-app-sandbox)。
