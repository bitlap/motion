# 统一版本与发布

macOS、Windows 与 iOS 共用 `X.Y.Z` 版本号，以单个 `vX.Y.Z` 标签发布到同一个 GitHub Release。文件名区分平台与架构，发布说明按 macOS、Windows、iOS 分章节。App Store Connect 的营销版本只有数字，例如 `1.0.0`，不带 `v` 或平台后缀；Apple 构建号单独递增。

## 版本与产物

| 平台 | 产物 | 安装与更新 |
| --- | --- | --- |
| macOS Apple Silicon / Intel | DMG、签名更新归档 | DMG 安装；应用内更新 |
| macOS 商店 Universal | 上传专用 PKG，不作为 GitHub 安装包公开 | TestFlight / App Store；待发布，见[商店渠道](macos-testflight.md) |
| Windows x64 | EXE、更新签名 | EXE 安装；应用内更新 |
| iPhone / iPad | App Store Connect 分发签名 IPA | 受邀成员通过 TestFlight 安装；IPA 不能直接侧载 |

`package.json`、npm lock、Cargo manifest / lock、桌面与 iOS Tauri 配置中的版本必须一致。`scripts/check-release.mjs` 检查版本及 `vX.Y.Z` 标签。关于页显示纯版本号。桌面与 iOS 前端分别输出到 `dist/` 与 `dist-ios/`，macOS 商店渠道独立输出到 `dist-macos-store/`，分平台构建仍保持隔离。

## 持续集成与发布流程

- `ci.yml`：普通 PR、`master` 推送与手动检查的统一入口。已识别的纯文档改动只判断范围；桌面或 iOS 专属修改只编译对应平台；共享和未知路径默认检查双方。共享前端在 Linux 上执行平台测试、类型检查和国际化检查，并生成桌面与 iOS 产物供普通桌面及 iOS 原生任务复用；商店任务单独生成对应渠道的前端。
- `desktop.yml`：由 CI 调用检查 macOS ARM64、macOS x64 和 Windows x64 后端，也支持独立手动检查；统一发布时生成三个桌面安装包及更新签名。Windows 不加载 iCloud 测试或实现。
- `ios.yml`：普通检查编译模拟器应用及 ARM64 后端，并保留 macOS 上的 iCloud 检查。默认不打包、上传模拟器应用；需要下载时，在 `CI` 或 iOS 手动运行中启用上传选项。
- `macos-testflight.yml`：PR 和主分支 CI 构建无签名商店 Universal 应用；统一标签发布时使用独立环境签名、生成 PKG 并上传 macOS TestFlight，不等待后续处理。
- `release.yml`：仅由 `v*` 标签推送启动，校验统一版本、标签、国际化及对应版本说明，再并行调用桌面打包、iOS 真机签名归档和 macOS 商店 Universal 签名。发布不再重复构建模拟器，也不等待模拟器任务。所有平台成功、Apple 接收上传后，才汇总产物并发布一个 GitHub Release。

标签必须指向已完成主分支 CI 的提交，发布流水线会检查同一提交是否存在成功的 `master` CI 记录。若标签推送过早，先等待 CI 成功，再重跑发布，不移动标签。Rust 依赖和编译缓存按平台、架构、Debug / Release、工具链及 Cargo 配置隔离，PR 只读取缓存；主分支和发布任务保存缓存。缓存不包含 Apple 钥匙串、描述文件或 API 密钥。共享前端产物只保留一天，按需上传的模拟器与分发安装包保留七天。

普通检查无需 Apple 凭据。iOS 使用 macOS 26 runner 与 iOS 26 或更高版本 SDK，并在构建前检查 SDK 版本；XcodeGen 使用固定版本并校验官方二进制的 SHA-256。DMG、Windows 安装包与 iOS IPA 先作为 Actions 产物保存；公开发布前校验这些安装包和三份桌面更新签名，生成统一 `SHA256SUMS.txt` 和 `latest.json`。商店 PKG 只在临时 runner 中生成并上传，不进入公开 Release 或校验清单。桌面更新清单只用于 DMG / Windows 安装渠道，iOS 和 macOS 商店版通过 TestFlight / App Store 更新。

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

1. 同步所有版本文件，并在 `docs/releases/X.Y.Z.md` 编写各平台更新说明，包含 `## macOS`、`## Windows`、`## iOS` 章节。参考 [1.0.0 发布说明](releases/1.0.0.md)。
2. 按改动范围完成构建和检查，提交并合并到 `master`，等待该提交的 `CI` 流水线成功。
3. 在所需提交创建并推送唯一版本标签：

```sh
node scripts/check-release.mjs desktop
node scripts/check-release.mjs ios
node --test scripts/release.test.mjs
git tag v1.0.0
git push origin v1.0.0
```

示例中的 `1.0.0` 必须替换为实际版本；公开发布或已被 Apple 接收的版本标签不可转移，公开安装包不覆盖。若标签首次构建失败且尚未产生任何分发，应先停止全部相关任务并核对后台状态，再以精确旧提交校验更新未发布标签；不得让两个提交并发发布同一版本。

4. 跟进 `Release` 流水线。上传成功后不等待 Apple 后续处理状态；需要安装时再查看 App Store Connect。上传成功表示 Apple 已接收，还需处理完成并分发到内部测试组，才能通过 TestFlight 安装。外部测试可能需要 Beta App Review；流水线不会自动提交 App Store 商店审核或公开发布 App。

同一发布任务重跑保持 Apple 构建号不变。若 Apple 已接受该构建，重复上传可能被拒绝：先核对后台状态，只重跑尚未成功的任务，不重复上传已完成的 iOS 或 macOS TestFlight 任务。`scripts/release.mjs` 对已公开的 GitHub Release 保持不覆盖行为。

## 参考

- [GitHub：在 macOS runner 安装 Apple 证书](https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications)
- [Apple：归档导出文件与 ExportOptions.plist](https://help.apple.com/xcode/mac/current/en.lproj/deva1f2ab5a2.html)
