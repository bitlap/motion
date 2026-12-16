# Motion 文档

[项目首页](../README.md) · [English](../README.en.md)

桌面和 App 内的 **设置 → 帮助** 提供中英文离线指南；关于页也可展开阅读。在线详细文档目前为中文，跟随主分支，安装版本的功能以对应发布说明为准。

使用应用可从“使用与备份”开始；从源码构建请阅读“开发与架构”、“iOS 开发”或“Android 开发”。

| 指南 | 内容 |
| --- | --- |
| [使用与备份](usage.md) | 编辑、导入、导出、备份与更新 |
| [云同步](sync.md) | iCloud、COS / S3 配置、删除传播、文档冲突、升级与失败重试 |
| [隐私政策](https://bitlap.org/motion/privacy/) · [English](https://bitlap.org/motion/privacy/en.html) | 本地数据、可选云同步、第三方服务和资料删除 |
| [开发与架构](development.md) | 环境配置、共享与平台代码、后端约束及桌面 iCloud 签名 |
| [Android 开发](android.md) | 正式 APK 安装与验签、调试构建、设备验证与数据保护 |
| [iOS 开发](ios.md) | 原生能力、小屏适配、构建与真机验证 |
| [macOS TestFlight 与商店沙盒](macos-testflight.md) | Universal 构建、目录授权、分发签名与标签上传 |
| [README 与商店展示图](app-store-screenshots.md) | 截图来源、尺寸、文案、生成步骤与上架前需补齐的素材 |
| [产品官网](../site/README.md) | 中英文页面、真实截图、构建检查与 GitHub Pages 部署 |
| [发布检查清单](../RELEASE_CHECKLIST.md) | 官网、实现、渠道与逐次证据核对 |
| [平台能力](platform-support.md) | 共享功能、原生适配、CI 与分发限制 |
| [统一发布](releases.md) | 所有平台共用版本和标签，分平台构建、签名及分发 |
| [代理工作约定](../AGENTS.md) | 按任务执行检查、发布及敏感资料保护 |
| [参与贡献](../CONTRIBUTING.md) | 代码注释、文档、检查与 PR 约定 |

仓库中的版本说明：[1.0.6](releases/1.0.6.md) · [1.0.5](releases/1.0.5.md) · [1.0.4](releases/1.0.4.md) · [1.0.3](releases/1.0.3.md) · [1.0.2](releases/1.0.2.md) · [1.0.1](releases/1.0.1.md) · [1.0.0](releases/1.0.0.md)。安装包及已发布版本以 [GitHub Releases](https://github.com/bitlap/motion/releases) 为准。

## 历史验证记录

以下记录只描述当时的检查范围和结果，不代表当前版本已完成相同检查，也不替代真机或多设备同步验收。

| 记录 | 内容 |
| --- | --- |
| [发布与平台审查，2026-12-15](validation/release-audit-2026-12-15.md) | 官网、平台能力、发布检查与 CI 范围 |
| [iOS，2026-12-12](validation/ios-2026-12-12.md) | 模拟器构建、原生 UI 检查与未覆盖项 |
| [界面检查，2026-12-12](validation/ui-2026-12-12.md) | 1.0.1 发布候选的主题、示例和小屏布局 |
| [移动端交互，2026-12-12](validation/mobile-interactions-2026-12-12.md) | 1.0.2 发布候选的菜单、滚动与移动操作入口 |
| [桌面与移动界面巡检，2026-12-12](validation/ui-audit-2026-12-12.md) | 1.0.2 发布候选的逐页交互、弹窗及验证边界 |
