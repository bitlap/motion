<p align="center"><img src="./logo.png" width="96" height="96" alt="Motion 图标"></p>
<h1 align="center">Motion</h1>
<p align="center">一款本地优先的开源知识库</p>

<p align="center">
  <a href="./README.en.md">English</a> ·
  <a href="#下载">下载</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#功能">功能</a> ·
  <a href="#导入">导入</a> ·
  <a href="#开发">开发</a> ·
  <a href="#许可证">GPL-3.0</a>
</p>

Motion 把文档、笔记和项目资料保存在你的设备上。可以导入 Notion 或飞书的资料，在项目空间中整理文档和画板，并按需使用 iCloud（macOS / iOS）或自己的腾讯云 COS、S3 兼容存储在支持的平台间同步。

## 界面预览

| 浅色 | 深色 |
| --- | --- |
| [![Motion 浅色主题下的 macOS 工作区](./docs/images/motion-light.png)](./docs/images/motion-light.png) | [![Motion 深色主题下的 macOS 工作区](./docs/images/motion-dark.png)](./docs/images/motion-dark.png) |

## 下载

桌面版在最新发布页按设备选择安装包。[最新版本](https://github.com/bitlap/motion/releases/latest) · [SHA-256 校验文件](https://github.com/bitlap/motion/releases/latest/download/SHA256SUMS.txt)

| 平台 | 安装包文件名后缀 |
| --- | --- |
| macOS · Apple Silicon | `macos-arm64.dmg` |
| macOS · Intel | `macos-x64.dmg` |
| Windows · x64 | `windows-x64.exe` |
| iPhone / iPad · iOS 16.4+ | 暂无公开安装入口；可从源码构建，后续单独通过 TestFlight / App Store 分发 |

已安装桌面版时，可在 **设置 → 通用 → 软件更新** 检查更新。macOS 也可以从 **Motion → 检查更新…** 打开。如果旧版只显示「打开发布页」，手动安装一次最新桌面版即可启用应用内更新。

## 功能

- **文档编辑**支持 Markdown 快捷输入、分栏、文字颜色、页面大纲和语法高亮。输入 `/` 可插入标题、表格、代码块或画板。标题可以折叠小节，列表可以回车续写，提示框可以更换图标。
- **画板**支持图形、便签、图片、手绘和连线，可对多个对象进行对齐、分布和分组，也可导出 PNG 或 SVG。
- **项目空间与标签页**可整理页面树、拖拽排序和跨空间移动页面。每个标签保留独立的前进和后退记录。在 macOS 上按住 `⌘` 点链接可在后台打开新标签。
- **跨空间搜索**可用 `⌘K` 或 `Ctrl+K` 搜索标题、正文和数据库内容，也可用 `⌘F` 或 `Ctrl+F` 在当前页查找。
- **页面历史与导出**可在右上角页面菜单的 **文档摘要 → 页面历史** 中比较或恢复历史版本。页面菜单也提供 **导出 Markdown** 和 **导出 PDF**。含附件的 Markdown 导出会打包成 ZIP。
- **数据库**提供表格、看板和日历三种视图，支持按字段筛选和排序。
- **本地导入与备份**支持 Notion 导出包、飞书 Markdown，以及包含当前空间和附件的 Motion 备份 ZIP。
- **可选的云同步**可通过已签名 macOS 应用的 iCloud 或私有 COS、S3 兼容存储桶同步文档、数据库和附件。发生冲突时可保留两份。
- **界面语言**可在 **设置 → 通用 → 语言** 切换简体中文或 English。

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
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

`npm run build` 在 macOS 上会先运行 iCloud 适配与配置检查，再进行类型检查和打包。也可用 `npm run test:icloud` 单独运行这些检查；非 macOS 平台不加载或运行 iCloud 测试。Windows 不显示 iCloud 入口，也不编译或注册 iCloud 后端命令，继续使用 COS / S3 同步。

在 macOS 上构建本地调试版。

```sh
npm run desktop -- build --debug --bundles app
```

生成的应用在 `src-tauri/target/debug/bundle/macos/Motion.app`。如需为本机构建的调试版添加临时签名，运行 `codesign --force --sign - src-tauri/target/debug/bundle/macos/Motion.app`。此临时签名不支持 iCloud；验证 iCloud 请使用下方专用签名构建命令。

### 桌面独立发布与应用内更新

用 `npm run desktop -- signer generate` 生成一套长期使用的 Tauri 更新签名密钥。在 GitHub Actions 中把公钥配置为变量 `MOTION_UPDATER_PUBLIC_KEY`，把私钥和密码分别配置为 Secret `TAURI_SIGNING_PRIVATE_KEY` 和 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。妥善备份私钥和密码，后续版本需要用同一套密钥签名。

PR 和推送到 `master` 会分别触发桌面与 iOS CI。桌面发布独立使用 `vX.Y.Z` 标签。发布时，先统一 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 和 `src-tauri/tauri.conf.json` 的项目版本，再推送对应的 `vX.Y.Z` 标签。发布流水线会上传 Apple Silicon、Intel Mac 和 Windows x64 安装包，同时生成签名更新包和 `latest.json`。

### iOS

使用同一套编辑器、数据格式和同步协议，适配 iPhone 与 iPad。开发需要完整 Xcode、稳定版 Rust、Node.js 和 XcodeGen；最低系统版本为 iOS 16.4。工程由受版本控制的 XcodeGen 配置生成，构建产物和本机签名资料不进入 Git。

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
npm run ios:init
npm run ios:build -- --simulator
# 指定已启动的模拟器
npm run ios:dev -- --device=SIMULATOR_UDID
npm run ios:test -- --device=SIMULATOR_UDID
```

真机签名通过本机环境变量 `APPLE_DEVELOPMENT_TEAM` 配置，并在 Xcode 中启用对应应用及 iCloud 容器权限。不要把账号、团队 ID、密码、私钥或描述文件提交到仓库。完整说明、功能对照和发布前验证清单见 [iOS 开发说明](docs/ios.md)。

iOS 独立版本维护在 `src-tauri/tauri.ios.conf.json`，发布标签为 `ios-vX.Y.Z`，不要求与桌面版本一致。`ios.yml` 在普通 CI 中构建无签名模拟器应用并检查真机后端；发布任务使用 `ios-release` 环境中的分发证书和描述文件导出 IPA，不自动上传 Apple。iOS Release 不覆盖桌面 latest 或 `latest.json`。配置项、产物用途和操作步骤见 [独立发布说明](docs/releases.md)。

### 目录结构

| 路径 | 内容 |
| --- | --- |
| [`src/shared/workspace`](./src/shared/workspace/) | 项目空间、页面树、标签、搜索、页面历史和设置 |
| [`src/shared/editor`](./src/shared/editor/) | 文档编辑、代码块、大纲和画板 |
| [`src/shared/database`](./src/shared/database/) | 表格、看板和日历 |
| [`src/shared/data`](./src/shared/data/) | 数据模型、持久化、导入与备份 |
| [`src/shared/sync`](./src/shared/sync/) | 云存储配置、同步和冲突处理 |
| [`src/shared/i18n`](./src/shared/i18n/) | 界面语言资源与语言切换 |
| [`src/shared/ui`](./src/shared/ui/) | 通用组件、主题和样式 |
| [`src/platform`](./src/platform/) | 构建目标与能力判断；`desktop/` 管理更新、关于窗口和 macOS 标题栏，`ios/` 管理原生桥接、安全区域及系统样式 |
| [`src-tauri/src/shared`](./src-tauri/src/shared/) | 桌面与 iOS 共用的本机存储、工作区事务和云同步后端 |
| [`src-tauri/src/platform`](./src-tauri/src/platform/) | 按目标编译的桌面更新、macOS 集成、Apple iCloud 适配和 iOS 启动入口 |
| [`src-tauri/ios`](./src-tauri/ios/) | iOS Swift / C++ 入口、工程规格、资源、权限及原生 UI 检查 |
| [`src-tauri/plugins/motion-mobile`](./src-tauri/plugins/motion-mobile/) | iOS 分享、打印、生命周期与 iCloud 元数据桥接 |

Rust 后端以 `main.rs → lib.rs → app.rs` 启动，`app.rs` 集中注册状态、插件和 IPC 命令。`shared/storage/` 管理本地资料库与工作区事务，`shared/sync/` 管理云同步、共用对象校验及服务商协议，`platform/` 隔离平台专属功能。COS / S3 的配置、网络传输和命令分别位于 `shared/sync/object_storage/` 的独立模块；新增服务商应复用 `shared/sync/keys.rs`，避免依赖其他服务商的实现。内部模块保持私有，仅公开启动入口和必要的 crate 内接口。

共享业务放在 `src/shared/` 和 Rust `shared/` 中，平台系统调用放在 `src/platform/`、Rust `platform/` 或原生插件中。共享界面按能力调用适配器，不复制一套移动编辑器。各平台复用相同的数据格式；平台发布流程不改变同步协议。

新增界面语言时，在 `src/shared/i18n/locales` 添加翻译文件，并在 `src/shared/i18n/index.ts` 注册。

## 导入

1. 在 Motion 中切到目标项目空间，打开左下角的 **导入与导出**。
2. 从 Notion 迁移时，导出包含子页面的 **Markdown & CSV** ZIP，在 Motion 中选择 **Notion、Markdown 或 Motion 备份**。从飞书迁移时，选择 **飞书 Markdown**，再选 `.md` 文件或包含附件的 ZIP。
3. 检查预览中的页面、附件和链接提示，再确认导入。

重复导入同一页面时会保留已有本机内容。Notion 数据库导入支持 CSV 记录和对应的子页面。公式、关系和视图配置目前需手动重建。

## 云同步与备份

桌面版把数据目录和主题记录在用户主目录的 `.motion/settings.json`。文档、项目空间目录和附件位于所选数据目录的 `library` 文件夹。macOS 默认使用 `~/Documents/motion`，Windows 使用系统设置的「文档」目录下的 `motion`，Linux 使用 XDG 文档目录下的 `motion`。

在 **设置 → 通用** 可以更改位置。Motion 复制完整资料库后切换到新目录，原目录保留一份副本。已有旧版资料的桌面环境会在首次启动时复制到新位置。左下角的 **导入与导出** 可以生成当前空间的备份 ZIP。恢复 Motion 备份会替换当前空间的内容。

### iCloud（macOS / iOS 原生应用）

在 **设置 → 云同步 → 服务商 → iCloud** 中点击「连接 iCloud」。用户只需在系统设置中登录 Apple 账户、开启 iCloud 云盘并允许 Motion 使用 iCloud，无需填写访问密钥。连接后默认开启自动同步，重启后保留连接；可以关闭自动同步或断开连接，已有本地及云端数据不会删除。

文档、项目空间和附件通过独立快照同步，本地资料库继续用于离线编辑。iCloud 由系统异步上传和下载；「已写入 iCloud」表示已交给系统，并不表示其他设备已经收到。多设备编辑沿用同步冲突检测和「保留两份并继续」。切换 Apple 账户后暂停同步，必须重新连接，避免自动向新账户上传。

iCloud 同步面向 macOS 和 iOS 原生应用；在登录同一 Apple 账户的设备上连接相同的 Motion 容器，即可使用同一份云端数据。iOS 的签名、运行和验证步骤见 [iOS 开发说明](docs/ios.md)。

**开发和发布配置：** 在 Apple Developer 后台为应用启用 iCloud，并关联对应容器。构建时使用本机钥匙串中的 Developer ID 签名身份，将匹配的描述文件放在 `src-tauri/.signing/Motion.provisionprofile`，由 iCloud 专用配置嵌入应用。该目录已加入 Git 忽略规则；账号、团队信息、证书和签名私钥不应写入公开文档。

```sh
# 构建带 iCloud 权限和 Developer ID 签名的应用
npm run desktop:icloud

# 本机验证时可构建调试版应用包
npm run desktop:icloud -- --debug --bundles app
```

新开发机器需先导入对应签名证书及私钥到钥匙串，并从 Apple Developer 后台下载与应用匹配的描述文件，放到 `src-tauri/.signing/Motion.provisionprofile`。若使用其他开发团队，应同时修改 Bundle ID、容器 ID、签名身份以及 `Entitlements.icloud.plist` 中的团队和应用标识，并重新生成匹配的描述文件。

默认开发构建及现有 CI 的临时签名不具备 iCloud 权限。正式对外分发还需完成 Apple 公证；公证不使用普通 Apple 账户密码，需配置合适的公证凭据。上线前需要用两台登录同一 Apple 账户的 Mac 验证上传、下载、离线恢复、账户退出及冲突保留。

### COS / S3

打开 **设置 → 云同步**，在服务商下拉框中选择「腾讯云 COS」或「自定义 S3」。保存后，只有所选服务会用于同步。不同设备应使用相同的服务、存储桶、地域和目录前缀。凭据仅在当前应用进程中有效，退出后需重新填写。

- **腾讯云 COS** · 填写包含 APPID 的桶名、地域、目录前缀和访问密钥。私有桶需要 `cos:GetBucket`，以及同步前缀下的 `cos:GetObject`、`cos:HeadObject` 和 `cos:PutObject`。
- **自定义 S3** · 填写服务的 Endpoint、桶名、签名地域、目录前缀和访问密钥。Endpoint 支持 HTTPS 和 HTTP，自建服务可以包含端口或代理路径。路径式寻址为默认选项，也可以选择虚拟主机式。私有桶需要 `s3:ListBucket`，以及同步前缀下的 `s3:GetObject` 和 `s3:PutObject`。

「测试连接」会检查同步目录的读取权限。首次同步时，示例空间可以接收云端已有资料。发生冲突时，可选择「保留两份并继续」。

## 参与贡献

欢迎提交 [Issue](https://github.com/bitlap/motion/issues) 或 [Pull Request](https://github.com/bitlap/motion/pulls)。反馈问题时，请带上运行平台、版本和复现步骤。涉及界面变动的 PR 可以附上截图。

## 许可证

Motion 使用 [GNU General Public License v3.0](./LICENSE)，SPDX 标识为 `GPL-3.0-only`。
