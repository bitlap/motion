<p align="center"><img src="./logo.png" width="96" height="96" alt="Motion 图标"></p>
<h1 align="center">Motion</h1>
<p align="center">一款本地优先的开源知识库</p>

<p align="center">
  <a href="#下载">下载</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#功能">功能</a> ·
  <a href="#开发">开发</a> ·
  <a href="#许可证">GPL-3.0</a>
</p>

Motion 把文档、笔记和项目资料放在你自己的设备上。可以导入 Notion 的 Markdown 和 CSV 导出包，把资料整理到不同项目空间，也可以用自己的腾讯云 COS 在桌面设备间同步。

## 界面预览

| 浅色 | 深色 |
| --- | --- |
| [![Motion 浅色主题下的 macOS 工作区](./docs/images/motion-light.png)](./docs/images/motion-light.png) | [![Motion 深色主题下的 macOS 工作区](./docs/images/motion-dark.png)](./docs/images/motion-dark.png) |

## 下载

从 [GitHub Releases](https://github.com/bitlap/motion/releases/latest) 获取最新版本。Apple Silicon Mac 选 `macos-arm64.dmg`，Intel Mac 选 `macos-x64.dmg`，Windows 选 `windows-x64.exe`。每个版本提供 SHA-256 校验文件。

## 功能

- **项目空间与页面树** — 按项目组织资料，搜索正文和数据库内容，在侧栏新建、复制、拖拽排序或跨空间移动页面。
- **多标签** — 在 macOS 上按住 `⌘` 点页面链接可在后台打开新标签。每个标签有自己的前进和后退记录。
- **块编辑** — 用 Markdown 快捷输入创建块，支持拖拽、分栏、文字颜色、页面大纲，以及带语法高亮的代码块。
- **数据库** — 支持表格、看板和日历三种视图，按字段筛选或排序。
- **本地导入与备份** — 导入 Notion 的 ZIP、Markdown 或 CSV，或导出当前空间及附件为 ZIP。
- **可选的 COS 同步** — 桌面版可连接私有存储桶，同步工作区、数据库和附件。冲突时可以保留本机和云端两份。

## 开发

### 环境要求

- Node.js 20.19+ 或 22.12+，以及 npm。
- macOS 桌面开发还需要 Rust 稳定版和 Xcode Command Line Tools。其他桌面平台的依赖见 [Tauri 环境要求](https://v2.tauri.app/start/prerequisites/)。

```sh
git clone https://github.com/bitlap/motion.git
cd motion
npm ci
```

### 本地运行

**macOS 桌面版**

```sh
npm run desktop -- dev
```

**Web 版**

```sh
npm run dev
```

浏览器打开 [127.0.0.1:1420](http://127.0.0.1:1420/)。Web 版把资料保存在当前浏览器，可通过 ZIP 与桌面版互相导入。

### 构建与测试

```sh
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

在 macOS 上构建本地调试版。

```sh
npm run desktop -- build --debug --bundles app
```

生成的应用在 `src-tauri/target/debug/bundle/macos/Motion.app`。如需为本机构建的调试版添加临时签名，运行 `codesign --force --sign - src-tauri/target/debug/bundle/macos/Motion.app`。

### 目录结构

| 路径 | 内容 |
| --- | --- |
| [`src/workspace`](./src/workspace/) | 项目空间、页面树、标签和设置 |
| [`src/editor`](./src/editor/) | 文档、块编辑、代码块和大纲 |
| [`src/database`](./src/database/) | 表格、看板和日历 |
| [`src/data`](./src/data/) | 数据模型、持久化、导入与备份 |
| [`src/sync`](./src/sync/) | COS 配置、同步和冲突处理 |
| [`src/ui`](./src/ui/) | 通用组件、主题和样式 |
| [`src-tauri`](./src-tauri/) | 桌面壳、本机存储和 COS 请求 |

## 从 Notion 迁移

1. 在 Notion 中导出 **Markdown & CSV**，并包含子页面。
2. 打开 Motion，切到目标项目空间，再点左下角的导入按钮选择 ZIP。
3. 检查预览中的页面、附件和链接提示，再确认导入。

重复导入同一页面时会保留已有本机内容。数据库导入支持 CSV 记录和对应的子页面。公式、关系和视图配置目前需手动重建。

## 云同步与备份

桌面版把数据目录和主题记录在用户主目录的 `.motion/settings.json`。文档、项目空间目录和附件位于所选数据目录的 `library` 文件夹。macOS 默认使用 `~/Documents/motion`，Windows 使用系统设置的「文档」目录下的 `motion`，Linux 使用 XDG 文档目录下的 `motion`。

在 **设置 → 全局 → 数据目录** 可以更改位置。Motion 复制完整资料库后切换到新目录，原目录保留一份副本。已有旧版资料的桌面环境会在首次启动时复制到新位置。在 **设置 → 项目空间 → 导出备份** 可以为当前空间生成备份 ZIP。

要连接 COS，打开 **设置 → 全局 → 云同步**，填写存储桶全名、地域、目录前缀和访问凭据。各设备使用相同的存储桶、地域和前缀。凭据仅在当前应用进程中有效，退出后需重新填写。

私有存储桶需要授予 `cos:GetBucket` 以列出同步目录，以及同步前缀下的 `cos:GetObject`、`cos:HeadObject` 和 `cos:PutObject` 权限。首次同步时，示例空间可以接收云端已有资料。发生冲突时，可选择「保留两份并继续」。

## 参与贡献

欢迎提交 [Issue](https://github.com/bitlap/motion/issues) 或 [Pull Request](https://github.com/bitlap/motion/pulls)。反馈问题时，请带上运行平台、版本和复现步骤。涉及界面变动的 PR 可以附上截图。

## 许可证

Motion 使用 [GNU General Public License v3.0](./LICENSE)，SPDX 标识为 `GPL-3.0-only`。
