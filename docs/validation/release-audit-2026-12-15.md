# 发布、官网与平台实现审查：2026-12-15

- 审查基线：`92322cdb62cb7501dedd354ff4da04fb5380c6d6`，对应官网上线后的主分支。
- 当前公开版本：GitHub Latest 为 `v1.0.6`，非草稿；已回读 Mac ARM64 / Intel、Windows EXE、Android ARM64 APK、更新清单及校验文件，资产均非空。
- 范围：发布流程、CI 触发、官网与文档说明、共享能力和原生适配入口。本记录不是所有设备的功能验收，也不创建新版本或修改既有标签。

## 发现与处理

| 发现 | 处理 | 验证 |
| --- | --- | --- |
| 原发布校验只判断说明文件非空，桌面汇总器只要求三平台章节 | 共享发布说明解析器；1.0.6 起必须有唯一且非空的四平台章节，兼容 CRLF，并保留旧版渠道范围 | 覆盖缺 Android、空节、重复标题、错误标题层级、旧版和跨大版本的回归 |
| 官网未纳入标签发布检查 | 三个渠道复用的校验增加官网构建和静态检查；发布清单要求对照本版实现与当前公开渠道核对文案、上线后回读 | 检查生成资源、两语链接、语言与下载元数据；内容语义和实际可用范围仍需人工核对 |
| 日常前端 CI 缺 Android、macOS 商店模式 | 增加两种 Vite 模式；macOS 后端额外检查商店特性 | 本地四模式构建及 TypeScript 检查通过；完整原生构建仍位于标签阶段 |
| 桌面测试命令未显式包含移动插件 workspace 成员 | 使用 `cargo test --workspace`，并修正共享移动插件原本只触发 iOS 检查的路径判定，避免遗漏 Android 分块传输的独立 Rust 测试 | 新 CI 在 macOS 和 Windows 分别执行；本地插件测试单独记录 |
| 纯网页不应触发应用构建，但缺少持续保护 | 轻量 scope job 始终运行范围回归，覆盖官网单独修改、网页与代码混合及跨目录重命名；CI 范围/发布脚本自身修改只触发前端校验 | 纯网页期望 frontend/desktop/ios 全为 false；未知或共享原生路径仍执行原生检查 |
| 官网没有说明 Android 预览状态和 Windows 系统签名限制；编辑功能说明落后 | 单独官网改动补齐中英文限制、代码块与公式介绍 | 独立纯官网 PR 验证应用任务跳过，Pages 发布后核对公网内容 |

上一次官网 PR 同时修改了 `.gitignore`、CI 范围脚本与网站。未知路径及 CI 基础设施变化采用完整检查，因此当时构建应用不代表「仅改网页」也会构建。保留轻量 `检查改动范围` 任务，可让同一提交的主分支 CI 留下成功记录，避免破坏标签发布前的精确提交校验。

## 平台实现核对

| 范围 | 结果与依据 |
| --- | --- |
| 共享编辑、表格/数据库、画板、空间/搜索/历史、帮助/关于/许可 | 四端使用共享前端；核对 `runtime.ts`、共享 UI 与移动入口。未把源码共用视为所有功能已在真机验收。 |
| macOS 两渠道 | 运行能力区分商店更新与直接安装更新；正式签名时共享 App Group。发布中的签名、Universal、公证与资料迁移仍按平台指南验证。 |
| Windows | 运行能力关闭 iCloud，保留桌面更新；本地资料为 AppData。更新签名不等同系统代码签名。 |
| iOS | Rust 插件桥接 Swift 分享、打印、外链、生命周期与云文件发现；私有本地库，iCloud 使用既有容器。完整 UIKit 编译在签名标签归档阶段。 |
| Android | Kotlin 适配文件保存、打印、系统栏、键盘和生命周期；Rust 使用分块传输及内置 TLS。无 iCloud 与桌面更新器。完整 Kotlin/NDK 构建在 APK 标签流程。 |

## 已执行的本地检查

- `node --test scripts/ci-changes.test.mjs scripts/release.test.mjs scripts/workflow-policy.test.mjs`：通过。
- `scripts/mobile-platform.test.mjs`、`scripts/macos-store-config.test.mjs`：通过。
- `npm run test:i18n`：7 项通过。
- TypeScript 检查及 Vite `production`、`ios`、`android`、`macos-store` 四种模式构建：通过。仍有既有的资源块超过 500 kB 提示，未作为已解决项。
- `node scripts/check-release.mjs desktop / ios`、`node scripts/check-release-notes.mjs`：通过。
- `python3 site/build.py`、`python3 site/check.py`：通过；生成站点小于 1 MiB。
- 插件 Rust 单元测试、远端 CI、纯官网跳过与公开 Pages 结果：见关联 PR 的实际运行记录，不把尚在运行的任务写成通过。

## 验证边界

本轮未重新安装各平台原生应用，未验证真实 iCloud 多设备、第三方输入法、系统分享取消、后台终止或 Android 真机覆盖升级。Android 1.0.6 仍未完成真机验收。未查询 Apple 后续处理或测试组安装状态，遵循上传受理后不等待的既有约定。上述项目必须在涉及对应行为的发布记录中单独标记，不能由官网检查或 CI 成功替代。
