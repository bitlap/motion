<p align="center"><img src="./logo.png" width="96" height="96" alt="Motion 图标"></p>
<h1 align="center">Motion</h1>
<p align="center">本地优先的开源知识工作台</p>
<p align="center"><a href="./README.en.md">English</a> · <a href="https://github.com/bitlap/motion/releases/latest">下载</a> · <a href="./docs/README.md">文档</a></p>
<p align="center">
  <a href="https://github.com/bitlap/motion/releases/latest"><img src="https://img.shields.io/github/v/release/bitlap/motion?style=flat" alt="最新发布版本"></a>
  <a href="#下载"><img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20iOS-64748b?style=flat" alt="支持平台：macOS、Windows、iOS"></a>
  <a href="https://github.com/bitlap/motion/actions/workflows/ci.yml"><img src="https://github.com/bitlap/motion/actions/workflows/ci.yml/badge.svg?branch=master" alt="持续集成"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-blue.svg" alt="GPL-3.0-only"></a>
</p>

Motion 将文档、数据库与画板放在同一工作台。资料保存在本机，可按需使用 iCloud、腾讯云 COS 或 S3 兼容存储同步。

## 下载

| 平台 | 安装方式 |
| --- | --- |
| macOS · Apple Silicon | [最新发布](https://github.com/bitlap/motion/releases/latest) — `macos-arm64.dmg` |
| macOS · Intel | [最新发布](https://github.com/bitlap/motion/releases/latest) — `macos-x64.dmg` |
| Windows · x64 | [最新发布](https://github.com/bitlap/motion/releases/latest) — `windows-x64.exe` |
| iPhone / iPad · iOS 16.4+ | [从源码构建](./docs/ios.md)，TestFlight 仅限受邀成员，暂无公开安装入口 |

所有平台共用版本号和一个 GitHub Release，安装包按平台区分；iOS 使用 TestFlight 分发。GitHub 桌面版在 **设置 → 通用 → 软件更新** 检查更新。另见 [安装包校验文件](https://github.com/bitlap/motion/releases/latest/download/SHA256SUMS.txt)和[发布说明](./docs/releases.md)。

macOS 原生 TestFlight 渠道正在接入，见[商店渠道说明](./docs/macos-testflight.md)。

macOS DMG 发布安装包使用 Developer ID 签名和 Apple 公证，并包含 iCloud 权限；Windows 支持 COS / S3。自行构建时的签名要求见[开发指南](./docs/development.md#icloud-签名)。

## 功能

- 块编辑器支持 Markdown 快捷输入、代码高亮、分栏、页面大纲，以及图片裁剪、描述和预览。
- 表格支持拖选区域、用 Shift + 方向键扩选、批量复制粘贴和插入行列。普通表格支持 CSV 往返，也可从 Excel 或飞书导入 `.xlsx`，每张工作表成为一个页面。
- 多维表格支持表格、看板与日历视图，也可嵌入正文直接编辑。
- 画板：图形、便签、图片、手绘和连线。
- 项目空间、页面树、标签页、搜索与页面历史。
- Notion 和飞书导入、Markdown / PDF 导出、ZIP 备份。
- 可选云同步：已签名 macOS / iOS 应用支持 iCloud，原生应用支持 COS / S3。
- 简体中文与英文界面，默认跟随系统语言；支持浅色与深色主题。

桌面和 App 均提供 **设置 → 帮助** 中英文离线指南。另见[使用与备份](./docs/usage.md)和[云同步、删除与冲突说明](./docs/sync.md)。

## 界面预览

**桌面 · 浅色主题**

以下为共享前端的桌面布局浏览器预览，使用演示资料；[截图清单](./docs/images/desktop/manifest.json)记录来源与尺寸。

| 文档编辑 | 数据库看板 | 画板编辑 |
| --- | --- | --- |
| [<img src="./docs/images/desktop/desktop-document.jpg" width="280" alt="文档编辑">](./docs/images/desktop/desktop-document.jpg) | [<img src="./docs/images/desktop/desktop-database.jpg" width="280" alt="数据库看板">](./docs/images/desktop/desktop-database.jpg) | [<img src="./docs/images/desktop/desktop-whiteboard.jpg" width="280" alt="画板编辑">](./docs/images/desktop/desktop-whiteboard.jpg) |

**移动端 · iOS · 浅色主题**

以下为真实 iPhone 模拟器界面，使用演示资料；[截图清单](./docs/images/ios/manifest.json)记录采集日期与原始尺寸。

| 文档编辑 | 数据库看板 | 画板编辑 |
| --- | --- | --- |
| [<img src="./docs/images/ios/iphone-document.png" width="220" alt="iOS 文档编辑">](./docs/images/ios/iphone-document.png) | [<img src="./docs/images/ios/iphone-database.png" width="220" alt="iOS 数据库看板">](./docs/images/ios/iphone-database.png) | [<img src="./docs/images/ios/iphone-whiteboard.png" width="220" alt="iOS 画板编辑">](./docs/images/ios/iphone-whiteboard.png) |

## 快速开始

安装 Node.js 24、npm、Rust stable 和 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)。

```sh
git clone https://github.com/bitlap/motion.git
cd motion
npm ci
npm run desktop -- dev
```

保存 React 或 CSS 文件后，开发窗口会热更新。修改 Rust 后，Tauri 会重新编译并重启开发窗口。可设置 `MOTION_DEV_PROFILE_DIR`，让调试版使用独立的设置和资料目录。

浏览器预览使用 `npm run dev`。iPhone 与 iPad 的构建步骤见 [iOS 指南](./docs/ios.md)。

## 参与贡献

欢迎提交问题和 PR。开发检查、中文注释及 PR 约定见[贡献指南](./CONTRIBUTING.md)。项目由 [bitlap](https://github.com/bitlap) 与[开源贡献者](https://github.com/bitlap/motion/graphs/contributors)维护。

## 许可证

[GNU General Public License v3.0](./LICENSE)，SPDX：`GPL-3.0-only`。应用的关于页提供完整许可证及第三方许可说明。
