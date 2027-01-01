<p align="center"><img src="./logo.png" width="96" height="96" alt="Motion 图标"></p>
<h1 align="center">Motion</h1>
<p align="center">本地优先的开源知识工作台</p>
<p align="center"><a href="https://bitlap.org/motion/">官网</a> · <a href="./README.en.md">English</a> · <a href="https://github.com/bitlap/motion/releases/latest">下载</a> · <a href="./docs/README.md">文档</a> · <a href="https://bitlap.org/motion/privacy/">隐私政策</a></p>
<p align="center">
  <a href="https://github.com/bitlap/motion/releases/latest"><img src="https://img.shields.io/github/v/release/bitlap/motion?style=flat" alt="最新发布版本"></a>
  <a href="#下载"><img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20iOS%20%7C%20Android-64748b?style=flat" alt="支持平台：macOS、Windows、iOS、Android"></a>
  <a href="https://github.com/bitlap/motion/actions/workflows/ci.yml"><img src="https://github.com/bitlap/motion/actions/workflows/ci.yml/badge.svg?branch=master" alt="持续集成"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-blue.svg" alt="GPL-3.0-only"></a>
</p>

Motion 将文档、普通表格、多维表格和画板放在同一个工作空间里。你可以从 Notion 或飞书导入资料。资料保存在本机，也可按需通过 iCloud、腾讯云 COS 或 S3 兼容存储同步。

## 下载

| 平台 | 安装方式 |
| --- | --- |
| macOS · Apple Silicon | [最新发布](https://github.com/bitlap/motion/releases/latest) — `macos-arm64.dmg` |
| macOS · Intel | [最新发布](https://github.com/bitlap/motion/releases/latest) — `macos-x64.dmg` |
| Windows · x64 | [最新发布](https://github.com/bitlap/motion/releases/latest) — `windows-x64.exe` |
| iPhone / iPad · iOS 16.4+ | [从源码构建](./docs/ios.md)，TestFlight 仅限受邀成员，暂无公开安装入口 |
| Android · ARM64 | [最新发布](https://github.com/bitlap/motion/releases/latest) — `android-arm64.apk` · [安装与验签](./docs/android.md) |

macOS、Windows 和 Android 安装包在同一个 GitHub Release 提供，iOS 通过 TestFlight 分发。GitHub 桌面版在 **设置 → 通用 → 软件更新** 检查更新。另见 [桌面安装包校验文件](https://github.com/bitlap/motion/releases/latest/download/SHA256SUMS.txt)和[版本记录](./docs/README.md)。

首次从 Android 调试版切换到正式签名版，请先逐个空间导出备份到应用外，再卸载调试版。之后可直接安装同一签名的新版 APK。

Mac 和 iOS 的 TestFlight 仅面向受邀成员。部分版本只发布 GitHub 安装包，各版本渠道见[发布说明](https://github.com/bitlap/motion/releases)。

macOS DMG 发布安装包使用 Developer ID 签名和 Apple 公证，并包含 iCloud 权限；Windows 支持 COS / S3。自行构建时的签名要求见[开发指南](./docs/development.md#icloud-签名)。

## 功能

- 文档支持 Markdown 快捷输入、嵌套列表、跨段编辑、公式、分栏和页面大纲。图片可裁剪、添加描述和预览。
- [代码块](./docs/usage.md#代码块)支持语法高亮、自定义标题、折叠、自动换行和高度调整。收起后仍可复制完整代码。
- 表格支持拖选区域、用 Shift + 方向键扩选、批量复制粘贴和插入行列。普通表格支持 CSV 往返，也可从 Excel 或飞书导入 `.xlsx`，每张工作表成为一个页面。
- 多维表格支持表格、看板与日历视图，也可嵌入正文直接编辑。
- [Web 访问](./docs/usage.md#web-访问)可让浏览器连接 Mac 直装版或 Windows 客户端，直接编辑桌面资料库，支持增量传输和重连后自动重试保存，默认关闭。
- [待办](./docs/usage.md#待办)支持清单、日期、优先级、标签和子任务，可将文档复选框加入待办并双向编辑。
- Mac 可按需开启[菜单栏日历和剪贴板历史](./docs/usage.md#扩展)，也可以在「设置 → 通知」单独开启待办提醒。
- 画板：图形、便签、图片、手绘和连线。
- 项目空间、页面树、标签页、搜索与页面历史。
- 从 Notion 或飞书导入。已有 Notion 页面可[预览增量修复](./docs/usage.md#修复已导入的-notion-页面)，保留在 Motion 中的后续编辑。支持 Markdown / PDF 导出和 ZIP 备份。
- 可选云同步：已签名 macOS / iOS 应用支持 iCloud，原生应用支持 COS / S3。
- 简体中文与英文界面，默认跟随系统语言；支持浅色与深色主题。

桌面和 App 均提供 **设置 → 帮助** 中英文离线指南。另见[使用与备份](./docs/usage.md)和[云同步、删除与冲突说明](./docs/sync.md)。

## 界面预览

参考 iAssets 的展示方式，以真实界面配合功能价值说明。README 与 App Store Connect 使用[同一套 PNG 展示图](./docs/images/app-store/manifest.json)，iOS 与 Mac 各 3 张。

**Mac**

| 让零散想法成为有序知识 | 看清每一步，推动项目进展 | 把思路画出来，让行动更清晰 |
| --- | --- | --- |
| [<img src="./docs/images/app-store/macos/zh-Hans/01-document.png" width="280" alt="让零散想法成为有序知识">](./docs/images/app-store/macos/zh-Hans/01-document.png) | [<img src="./docs/images/app-store/macos/zh-Hans/02-database.png" width="280" alt="看清每一步，推动项目进展">](./docs/images/app-store/macos/zh-Hans/02-database.png) | [<img src="./docs/images/app-store/macos/zh-Hans/03-whiteboard.png" width="280" alt="把思路画出来，让行动更清晰">](./docs/images/app-store/macos/zh-Hans/03-whiteboard.png) |

**iOS · iPhone**

| 让零散想法成为有序知识 | 看清每一步，推动项目进展 | 把思路画出来，让行动更清晰 |
| --- | --- | --- |
| [<img src="./docs/images/app-store/ios/zh-Hans/01-document.png" width="220" alt="让零散想法成为有序知识">](./docs/images/app-store/ios/zh-Hans/01-document.png) | [<img src="./docs/images/app-store/ios/zh-Hans/02-database.png" width="220" alt="看清每一步，推动项目进展">](./docs/images/app-store/ios/zh-Hans/02-database.png) | [<img src="./docs/images/app-store/ios/zh-Hans/03-whiteboard.png" width="220" alt="把思路画出来，让行动更清晰">](./docs/images/app-store/ios/zh-Hans/03-whiteboard.png) |

Mac 画面来自共享前端的桌面布局预览，iOS 画面采集自真实 iPhone 模拟器；均使用演示资料。原始截图保留，排版与再生成步骤见[素材说明](./docs/app-store-screenshots.md)。

## 快速开始

安装 Node.js 24、npm、Rust stable 和 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)。

```sh
git clone https://github.com/bitlap/motion.git
cd motion
npm ci
npm run desktop -- dev
```

保存 React 或 CSS 文件后，开发窗口会热更新。修改 Rust 后，Tauri 会重新编译并重启开发窗口。普通桌面调试构建可设置 `MOTION_DEV_PROFILE_DIR`，使用独立的设置和资料目录；Android、iOS 和 macOS 商店构建仍使用系统管理的沙盒。

浏览器预览使用 `npm run dev`。移动端构建见 [iOS 指南](./docs/ios.md)和 [Android 指南](./docs/android.md)。

## 参与贡献

欢迎提交问题和 PR。开发检查、中文注释及 PR 约定见[贡献指南](./CONTRIBUTING.md)。项目由 [bitlap](https://github.com/bitlap) 与[开源贡献者](https://github.com/bitlap/motion/graphs/contributors)维护。

## 许可证

[GNU General Public License v3.0](./LICENSE)，SPDX：`GPL-3.0-only`。应用的关于页提供完整许可证及第三方许可说明。
