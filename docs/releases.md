# 统一版本与发布

macOS、Windows、iOS 和 Android 共用 `X.Y.Z` 版本号。一个 `vX.Y.Z` 标签分别启动桌面 GitHub Release、iOS TestFlight 和 macOS TestFlight 三套独立工作流。1.0.7 和 1.0.8 只发布 GitHub 安装包，两个 TestFlight 工作流仅执行版本校验。文件名区分平台与架构，发布说明按 macOS、Windows、iOS、Android 分章节。App Store Connect 的营销版本只有数字，例如 `1.0.0`，不带 `v` 或平台后缀；Apple 构建号单独递增。

发布前执行[发布检查清单](../RELEASE_CHECKLIST.md)，同时核对[平台能力](platform-support.md)和中英文官网；不要仅检查安装包构建。

App Store Connect 的应用信息和 TestFlight 测试信息分别保存隐私政策网址。更新时按[官网语言对照表](../site/README.md#应用隐私政策)核对简体中文和英文，保存后回读两组字段。

## 版本与产物

| 平台 | 产物 | 安装与更新 |
| --- | --- | --- |
| macOS Apple Silicon / Intel | DMG、签名更新归档 | DMG 安装；应用内更新 |
| macOS 商店 Universal | 上传专用 PKG，不作为 GitHub 安装包公开 | TestFlight / App Store；自 1.0.4 起构建上传，见[商店渠道](macos-testflight.md) |
| Windows x64 | EXE、更新签名 | EXE 安装；应用内更新 |
| Android ARM64 | [正式签名 APK 和对应的 .apk.sha256](android.md) | GitHub Release 下载，手动覆盖安装，独立于桌面更新清单 |
| iPhone / iPad | App Store Connect 分发签名 IPA（Actions 产物） | 受邀成员通过 TestFlight 安装；IPA 不能直接侧载 |

`package.json`、npm lock、Cargo manifest / lock、桌面与 iOS Tauri 配置中的版本必须一致。`scripts/check-release.mjs` 检查版本及 `vX.Y.Z` 标签。Android 继承基础 Tauri 版本，前端单独输出到 `dist-android/`。关于页显示纯版本号。桌面与 iOS 前端分别输出到 `dist/` 与 `dist-ios/`，macOS 商店渠道独立输出到 `dist-macos-store/`，分平台构建仍保持隔离。

## 持续集成与发布流程

- `android.yml` 由 `desktop.yml` 在版本校验通过后调用，构建 ARM64 Release APK。手动运行只会产生调试包或指定标签的未签名构建，不会接触发布密钥。
- `ci.yml`：PR 和 `master` 推送按改动范围检查。纯官网或文档改动只运行轻量范围检查，官网由独立 `pages.yml` 检查部署；纯前端修改运行共享回归、TypeScript 与桌面/iOS/Android/macOS 商店四种前端模式构建，不启动 Rust；原生修改按平台运行 macOS x64、Windows x64 后端测试或 iOS ARM64 库检查。普通 CI 不构建模拟器 App、商店 Universal 或安装包，不读取分发凭据。
- `desktop.yml`（Desktop Release）：仅由 `v*` 标签推送启动，独立构建 macOS ARM64/x64 DMG、Windows x64 EXE 及更新签名，随后校验并发布 GitHub Release。桌面安装包就绪后先发布。独立的 Android 签名任务完成后向同一 Release 追加 APK 和 SHA-256 文件，并核对上传摘要。不会改写已有同名文件。
- `ios-testflight.yml`（iOS TestFlight）：仅由同一 `v*` 标签启动，独立执行 iOS 真机签名、归档、IPA 导出与 TestFlight 上传。IPA 保存为本工作流的 Actions 产物，保留七天。
- `macos-testflight.yml`（macOS TestFlight）：仅由同一 `v*` 标签启动，独立构建、签名 Universal 商店应用，生成 PKG 并上传 TestFlight，不等待 Apple 后续处理。
- `release-validation.yml`：供三个 tag 工作流复用的发布前检查，不负责构建或跨渠道汇总。检查统一 `vX.Y.Z` 版本、非空分平台发布说明、官网源码与资源，以及同一提交的 `master` CI 记录。官网内容是否准确仍按发布清单对照实现和公开版本人工核对。

三个发布渠道互不调用，不能通过 PR、分支推送或手动启动分发工作流；`CI` 仍可手动运行验证。标签必须指向已完成主分支 CI 的提交。若标签推送过早，等待 CI 成功后只重跑所需渠道，不移动标签。某套 TestFlight 的凭据、签名或上传失败不会阻塞桌面 GitHub Release，两个 Apple 渠道也互不阻塞。

Rust 缓存按平台、检查/发布模式与工具链隔离；PR 只读取缓存，主分支和发布任务保存缓存。缓存不包含 Apple 钥匙串、描述文件或 API 密钥。CI 前端产物保留一天，分发 IPA 保留七天。完整 Xcode 应用和 macOS ARM64/Universal 打包检查移到 tag 发布阶段；日常 CI 的 iOS 库检查不替代 Swift/UIKit 编译和真机验证。

iOS tag 归档使用 macOS 26 runner 与 iOS 26 或更高版本 SDK，构建前检查 SDK；XcodeGen 使用固定版本并校验官方二进制 SHA-256。商店 PKG 只在临时 runner 中生成并上传，不进入公开 Release 或校验清单。

桌面公开发布前仍要求三个安装包和三份更新签名齐全，并生成 `SHA256SUMS.txt` 与 `latest.json`。iOS 和 macOS 商店版由 TestFlight / App Store 更新，不进入桌面更新清单。

## Android 签名

`android-release` 环境仅允许 `v*` 标签。环境 Secrets 为 `ANDROID_KEYSTORE_BASE64`（PKCS#12 密钥库的单行 Base64，别名 `motion`）和 `ANDROID_KEYSTORE_PASSWORD`（库和私钥使用同一口令）。签名步骤在独立运行器上执行，先检查包名、版本、架构和调试标记，再执行 zipalign、apksigner 及证书指纹验证。只有追加产物的任务可写入 Release，构建和签名任务只读。

签名密钥与口令需分开离线备份。不要为后续版本重新生成密钥。Android 校验文件独立于桌面 `SHA256SUMS.txt` 和 `latest.json`。补发旧版本时必须使用对应的原始标签，见 [Android 指南](android.md)。

## 凭据

桌面需要仓库变量 `MOTION_UPDATER_PUBLIC_KEY` 和 Secrets `TAURI_SIGNING_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。这些签名用于安装更新的完整性验证，不等同于 Apple Developer ID、公证或 Windows 代码签名。macOS 正式发布另行使用 Developer ID 签名、Apple 公证与 iCloud 分发描述文件，验证 Gatekeeper 和公证票据后才收集产物；Windows 安装包未配置代码签名。macOS iCloud 构建要求见 [开发指南](development.md#icloud-签名)。

iOS 使用 GitHub `ios-release` Environment，只允许 `v*` 标签进入，脚本进一步要求精确的 `vX.Y.Z` 标签。普通 PR、分支推送及手动检查不读取环境 Secrets。

| Secret | 内容 |
| --- | --- |
| `IOS_DISTRIBUTION_CERTIFICATE_BASE64` | Apple Distribution 证书及私钥导出的 P12，经过 Base64 编码 |
| `IOS_CERTIFICATE_PASSWORD` | P12 导出密码 |
| `IOS_PROVISIONING_PROFILE_BASE64` | 与应用 Bundle ID 和 iCloud 容器匹配的 App Store 分发描述文件，经过 Base64 编码 |
| `ASC_KEY_ID` | App Store Connect 团队 API 密钥的 Key ID |
| `ASC_ISSUER_ID` | App Store Connect 团队 API 密钥的 Issuer ID |
| `ASC_PRIVATE_KEY` | 对应 `.p8` 私钥的完整 PEM 内容 |

流水线从描述文件提取团队和应用标识，使用临时钥匙串及受限目录，结束时清理证书和 API 密钥。具体账号、团队、密钥值与签名资料不写入源码、公开文档或发布说明。可以复用仍有效且有权限的团队 API 密钥及分发证书，iOS 描述文件必须匹配 Motion 的 Bundle ID 和 iCloud 容器；macOS Developer ID 描述文件不能用于 iOS。

## macOS 签名与公证

`macos-release` 环境保存 `MACOS_DEVELOPER_ID_CERTIFICATE_BASE64`（包含私钥的 Developer ID Application P12）、`MACOS_CERTIFICATE_PASSWORD`、`MACOS_PROVISIONING_PROFILE_BASE64`（匹配应用与 iCloud 的 Developer ID 描述文件），以及团队 API 凭据 `ASC_KEY_ID`、`ASC_ISSUER_ID`、`ASC_PRIVATE_KEY`。可以复用 iOS 上传使用的团队 API 密钥，不能用 Apple Distribution 证书替代 Developer ID Application。

流水线验证描述文件有效期、应用与容器、分发范围和证书指纹，创建临时钥匙串，并从描述文件生成带团队信息的临时权限文件；账号与团队具体值不写入公开文档或发布配置。Tauri 使用同一份应用包完成签名、公证与装订，随后运行 `codesign --verify`、`stapler validate`、`spctl --assess`。任一步骤失败就停止发布，不退回临时签名；任务结束后清理证书、描述文件与 API 私钥。

## macOS TestFlight

商店签名、沙盒资料路径及 `macos-testflight` Environment 的 Secrets 见[专门说明](macos-testflight.md)。该渠道与 `macos-release` 的 Developer ID / 公证保持独立，可复用团队 API 密钥及应用分发私钥。

## 发布步骤

1. 按发布清单核对官网、README、离线帮助与各平台实现；更新预览、内测和正式分发限制。官网修改通过独立 Pages 工作流上线后回读。同步所有版本文件，并在 `docs/releases/X.Y.Z.md` 编写各平台更新说明，包含 `## macOS`、`## Windows`、`## iOS`、`## Android` 章节。参考 [1.0.6 发布说明](releases/1.0.6.md)。
2. 按改动范围完成构建和检查，提交并合并到 `master`，等待该提交的 `CI` 流水线成功。
3. 在所需提交创建并推送唯一版本标签：

```sh
node scripts/check-release.mjs desktop
node scripts/check-release.mjs ios
node scripts/check-release-notes.mjs
node --test scripts/release.test.mjs
git tag v1.0.0
git push origin v1.0.0
```

示例中的 `1.0.0` 必须替换为实际版本；公开发布或已被 Apple 接收的版本标签不可转移，公开安装包不覆盖。若标签首次构建失败且尚未产生任何分发，应先停止全部相关任务并核对后台状态，再以精确旧提交校验更新未发布标签；不得让两个提交并发发布同一版本。

4. 分别跟进 `Desktop Release`、`iOS TestFlight` 和 `macOS TestFlight` 三套流水线，确认 GitHub Release 中已包含 Android APK 和校验文件。上传成功后不等待 Apple 后续处理状态；需要安装时再查看 App Store Connect。上传成功表示 Apple 已接收，还需处理完成并分发到内部测试组，才能通过 TestFlight 安装。外部测试可能需要 Beta App Review；流水线不会自动提交 App Store 商店审核或公开发布 App。

拆分后的两个 Apple 渠道从 `1000.0.1` 构建号段开始，以各自工作流的 `run_number` 编码为 `4.2.2` 位数字格式，避免新工作流从 1 开始而低于历史构建号。同一任务重跑保持构建号不变。若 Apple 已接受该构建，重复上传可能被拒绝：先核对后台状态，只重跑尚未成功的任务，不重复上传已完成的 iOS 或 macOS TestFlight 任务。`scripts/release.mjs` 对已公开的 GitHub Release 保持不覆盖行为。

## 参考

- [GitHub：在 macOS runner 安装 Apple 证书](https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications)
- [Apple：归档导出文件与 ExportOptions.plist](https://help.apple.com/xcode/mac/current/en.lproj/deva1f2ab5a2.html)
