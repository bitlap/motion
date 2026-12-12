# 桌面与 iOS 独立发布

所有源码位于同一个 `bitlap/motion` 仓库。共用编辑器、资料库格式及同步协议，但桌面与 iOS 分别构建、签名、编号和发布。当前不提供 Android 构建。

## 版本与产物

| 渠道 | 版本来源 | 标签 | 分发产物与安装方式 |
| --- | --- | --- | --- |
| 桌面 | `package.json`、npm lock、Cargo manifest / lock、`src-tauri/tauri.conf.json` 保持一致 | `vX.Y.Z` | macOS DMG、Windows EXE、签名更新包与 `latest.json` |
| iOS | `src-tauri/tauri.ios.conf.json` 的 `version` | `ios-vX.Y.Z` | App Store Connect 签名 IPA；用户通过开放后的 TestFlight / App Store 安装 |

iOS 的营销版本不随桌面版本变动；`MOTION_BUILD_NUMBER` 控制 iOS 构建号，发布 CI 使用 iOS 工作流自己的运行编号。关于页面读取对应构建的版本。iOS 不生成桌面更新清单，发布时明确设置 `--latest=false`，不会改变桌面更新器依赖的 GitHub latest release。

## 持续集成

PR 和 `master` 推送同时触发两条流水线：

- `desktop.yml`：macOS ARM64、macOS x64、Windows x64；类型检查、共享前端构建、对应 Rust 编译或已有后端测试。Windows 不加载 iCloud 测试及后端实现。
- `ios.yml`：完整模拟器应用构建与 ARM64 真机 Rust 编译检查，不使用签名密钥；保存七天的模拟器 ZIP 供开发者下载。此 ZIP 不能安装到实体 iPhone。

CI 使用固定版本并校验 SHA-256 的官方 XcodeGen 二进制，避免依赖 Homebrew 的 Intel 源码构建。普通 CI 不需要 Apple 账户、证书或描述文件。签名发布只在相应版本标签或 `master` 上的手动发布任务中执行。两条流水线使用独立并发组和产物名。

## 桌面发布

配置现有 Tauri 更新签名公钥及私钥后，更新桌面版本文件，运行：

```sh
node scripts/check-release.mjs desktop
# 提交版本变更后，给所需提交打标签并推送
git tag vX.Y.Z
git push origin vX.Y.Z
```

也可以在 `Desktop CI and Release` 的手动任务中填写桌面标签。桌面发布保留现有 GitHub latest、安装包文件名和更新签名协议。

## iOS 发布配置

在 GitHub 创建 `ios-release` Environment，把以下值保存为环境 Secrets。普通 PR 无权读取这些值，环境可按维护策略配置发布权限。

| Secret | 内容 |
| --- | --- |
| `IOS_DISTRIBUTION_CERTIFICATE_BASE64` | Apple Distribution 证书及私钥导出的 P12，经过 Base64 编码 |
| `IOS_CERTIFICATE_PASSWORD` | P12 导出密码 |
| `IOS_PROVISIONING_PROFILE_BASE64` | 与应用 Bundle ID 和 iCloud 容器匹配的 App Store 分发描述文件，经过 Base64 编码 |

流水线从描述文件提取团队和签名标识，放入临时环境，不在仓库和公开说明中保存个人身份信息。证书导入 runner 临时钥匙串，任务结束始终尝试清理。凭据缺失或描述文件类型不匹配时明确失败，不回退为未签名 IPA。

更新独立的 iOS 版本，运行：

```sh
node scripts/check-release.mjs ios
npm run ios:build -- --simulator
# 提交版本变更后，给所需提交打标签并推送
git tag ios-vX.Y.Z
git push origin ios-vX.Y.Z
```

也可在 `iOS CI and Release` 手动任务中填写 iOS 标签。发布会生成独立 GitHub Release 和 IPA 校验文件。已经发布的版本不覆盖，同名标签也不能转移到其他提交。

此流程仅导出 IPA，不自动上传 Apple、开放 TestFlight 或提交商店审核。维护者使用 Xcode Organizer 或 Transporter 将 IPA 上传 App Store Connect，完成 Apple 要求的隐私说明、截图、测试分发及审核，再在 README 公布真实安装入口。GitHub 的 App Store 签名 IPA 不能作为用户直接安装包。

本机可通过 `npm run ios:archive` 生成真机归档，签名环境沿用 [iOS 开发说明](ios.md)。本地开发不使用 CI 专用的 `ios-signing.mjs`，该脚本只操作托管 runner。

## 参考

- [GitHub：在 macOS runner 安装 Apple 证书](https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications)
- [Apple：归档导出文件与 ExportOptions.plist](https://help.apple.com/xcode/mac/current/en.lproj/deva1f2ab5a2.html)
