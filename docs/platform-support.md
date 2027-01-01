# 平台能力与发布核对

此表区分共享实现、平台适配和分发限制，不代表每次发布已完成真机测试。实际验证结果写入当次[发布检查记录](../RELEASE_CHECKLIST.md)。浏览器开发预览不是本页中的原生安装渠道。

| 能力 | macOS DMG | macOS 商店 / TestFlight | Windows | iOS | Android |
| --- | --- | --- | --- | --- | --- |
| 文档、代码块、公式、普通表格、多维表格、画板 | 共享前端 | 共享前端 | 共享前端 | 共享前端，触控适配 | 共享前端，触控适配 |
| 搜索、页面历史、空间、回收站与恢复冲突 | 共享逻辑 | 共享逻辑 | 共享逻辑 | 底部面板及移动入口 | 底部面板及系统返回 |
| 待办、清单与文档关联 | 共享逻辑 | 同左 | 同左 | 同左 | 同左 |
| 菜单栏日历、剪贴板历史 | 可选本机扩展，默认停用 | 同左 | 不支持 | 不支持 | 不支持 |
| 待办和日历系统提醒 | 分别开启，默认关闭 | 同左 | 不支持 | 不支持 | 不支持 |
| 登录时自动启动 | macOS 13 起默认开启 | macOS 13 起手动开启 | 默认开启 | 不提供 | 不提供 |
| 内嵌 Web 服务 | 默认关闭 | 不提供 | 默认关闭 | 不提供 | 不提供 |
| 默认本地库 | `~/Documents/Motion`，可沿用商店版库 | 沙盒 App Group，可授权打开直装版库 | 系统「文档」下的 `Motion` | 私有 Application Support | 应用私有数据目录 |
| 自选本地资料目录 | 支持 | 支持，安全书签授权 | 支持 | 使用导入/导出迁移 | 使用导入/导出迁移 |
| iCloud | 正式签名及容器授权 | 正式签名及容器授权 | 不支持 | 正式签名及容器授权 | 不支持 |
| COS / S3、删除记录及文档冲突协议 | 共享 Rust | 共享 Rust | 共享 Rust | 共享 Rust | 共享 Rust，NDK 构建 TLS |
| Markdown / ZIP 等文件导出 | 系统保存 | 系统保存 | 系统保存 | 分享面板 / 存储到文件 | 系统文档选择器 |
| PDF / 打印 | 桌面打印流程 | 桌面打印流程 | 桌面打印流程 | UIKit 打印 | Android 打印服务 |
| 语言、明暗主题、离线帮助、关于及开源许可 | 共享 | 共享 | 共享 | 共享，原生安全区域适配 | 共享，系统栏与键盘适配 |
| 安装与更新 | DMG / 应用内签名更新 | TestFlight / App Store | EXE / 应用内签名更新 | 受邀 TestFlight | Release ARM64 APK，手动覆盖安装 |

## 审查入口

- 平台与更新能力：`frontend/src/platform/runtime.ts`、`scripts/mobile-platform.test.mjs`。关于页与离线帮助复用 `frontend/src/shared/ui/AppInformation.tsx`、`HelpGuide.tsx`。
- 生命周期、移动二进制与系统交互：`frontend/src/platform/mobile/`、`binary.ts`、`native/plugins/motion-mobile/`。Android 不能直接照搬 iOS Raw IPC，分块传输的 Rust 测试须通过 `cargo test --workspace` 执行。
- 同步与存储：`native/src/shared/`、`native/src/platform/apple/`、`native/src/platform/macos/`；iCloud 编译及 UI 只在 Apple 平台开放。
- 四种前端构建模式由 `frontend/vite.config.ts` 注入能力；普通桌面、iOS、Android 与商店输出目录独立。macOS 商店后端另检查 `macos-app-store` 特性，关闭自更新安装器。
- 完整 Swift/UIKit、Kotlin/NDK 和签名应用构建在标签阶段运行；日常前端或 Rust 单元测试通过不能替代完整原生编译、真机键盘、系统导出和跨设备同步验收。

## 当前分发边界

Android 1.0.6 已提供正式签名 APK，仍带开发预览提示，尚未完成真机验收；应在官网、说明与发布记录中保持一致。Windows EXE 未做系统代码签名。iOS 与 macOS TestFlight 目前仅限受邀测试，不提供虚构的公开邀请或 App Store 下载入口。

有新功能或平台能力变化时，同时检查共享界面、原生插件、权限、中文/英文帮助及官网。平台暂不支持的能力应说明替代入口或限制，不能仅凭桌面功能存在就宣传全端可用。
