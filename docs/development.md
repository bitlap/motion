# 开发指南

## 环境与运行

使用 Node.js 24、npm 和 Rust stable。原生桌面依赖参见 [Tauri 环境要求](https://v2.tauri.app/start/prerequisites/)；macOS 还需要 Xcode Command Line Tools，iOS 需要完整 Xcode 和 XcodeGen。

```sh
git clone https://github.com/bitlap/motion.git
cd motion
npm ci
npm run desktop -- dev
```

Web 预览使用 `npm run dev`，访问终端输出的本地地址（默认 `http://127.0.0.1:1420`）。开发预览的资料保存在当前浏览器。桌面内嵌服务复用打包的前端资源，通过入口标记接入桌面会话，详见 [Web 访问](usage.md#web-访问)。iOS 的模拟器与真机构建见 [iOS 指南](ios.md)。Android 真机调试与 APK 构建见 [Android 指南](android.md)。

macOS 的系统通知需要使用应用包实测。若本机已安装正式版，建议用 `npm run desktop -- build --debug --bundles app --config '{"identifier":"org.bitlap.motion.preview"}'` 构建独立预览包，放在项目的 `native/target` 下运行。相同标识可能导致点击通知时唤起已安装的版本，系统临时目录中的应用也可能无法注册通知。测试时在「扩展 → 日历 → 提醒」选择非当天日期发送测试通知，再切回今天并点击系统横幅，核对浮窗选中的是通知日期且不会立即消失。

## 构建与检查

```sh
npm run build
cargo test --locked --manifest-path native/Cargo.toml
cargo fmt --manifest-path native/Cargo.toml -- --check
```

`npm run build` 在类型检查与打包前执行移动能力、空间与删除恢复、表格及弹窗布局检查；macOS 额外运行 iCloud 检查，其他平台跳过 iCloud 检查。Windows 不编译或注册 iCloud 后端命令。`npm run build:ios` 使用同一组构建前检查，`npm run build:macos-store` 只执行类型检查与商店前端打包，商店 CI 另行运行平台、签名配置及国际化检查。

CI 按路径区分官网、共享前端与平台后端。纯官网/文档只运行轻量范围检查，官网另由 Pages 构建部署；前端检查覆盖桌面、iOS、Android、macOS 商店四种模式。桌面后端使用 `cargo test --workspace` 包含移动插件单元测试，macOS 常规测试与商店后端特性检查并行运行，各自缓存 Rust 依赖。两项 macOS 检查均省略调试符号，保留调试断言。完整平台归档与签名仍只在标签阶段执行，详见[发布清单](../RELEASE_CHECKLIST.md)和[平台能力](platform-support.md)。

国际化与富文本编辑的独立检查分别为 `npm run test:i18n` 和 `npm run test:editor`。弹窗布局检查依赖 Chromium；未找到浏览器时会跳过，构建通过不等于布局检查已经执行。具体环境和检查范围见 [iOS 验证](ios.md#验证)。

macOS 调试应用可用 `npm run desktop -- build --debug --bundles app` 构建，产物位于 `native/target/debug/bundle/macos/Motion.app`。默认开发及 CI 临时签名不具备 iCloud 权限。

## 代码结构

仓库按职责划分为 `frontend/`（React 界面）和 `native/`（Rust 后端及原生工程）。前端入口、静态资源和 Vite / TypeScript 配置集中在 `frontend/`；根目录保留依赖管理和统一命令。Rust 内部保留 Cargo 标准的 `src/` 目录。

| 路径 | 内容 |
| --- | --- |
| [`frontend/src/shared/workspace`](../frontend/src/shared/workspace/) | 工作区入口。`navigation/` 管理侧栏和标签，`pages/` 管理历史、打印和回收站，`spaces/` 管理项目空间，`tools/` 放置搜索、设置与导入导出面板 |
| [`frontend/src/shared/editor`](../frontend/src/shared/editor/) | 文档编辑入口。`text/` 管理文本选区和粘贴，`blocks/` 管理通用块操作，`sections/` 管理章节，`document/` 放置文档菜单和大纲，`code/`、`media/` 和 `board/` 分别管理代码块、媒体和画板 |
| [`frontend/src/shared/sheet`](../frontend/src/shared/sheet/) | 普通表格的网格、工具栏、编辑、选区、剪贴板与数据规则 |
| [`frontend/src/shared/database`](../frontend/src/shared/database/) | 多维表格的表格、看板和日历视图 |
| [`frontend/src/shared/data`](../frontend/src/shared/data/) | 通用数据模型、持久化和页面版本。`archive/` 管理导入、导出与备份 |
| [`frontend/src/shared/sync`](../frontend/src/shared/sync/) | 云存储配置、同步和冲突处理 |
| [`frontend/src/shared/i18n`](../frontend/src/shared/i18n/) | 界面语言资源与语言切换 |
| [`frontend/src/shared/ui`](../frontend/src/shared/ui/) | 通用组件、主题和样式 |
| [`frontend/src/platform`](../frontend/src/platform/) | 构建目标、能力判断和外链适配；`desktop/` 管理更新、关于窗口和 macOS 标题栏，`mobile/` 管理原生桥接、安全区域及系统样式 |
| [`native/src/shared`](../native/src/shared/) | 桌面与移动端共用的本机存储、工作区事务和云同步后端 |
| [`native/src/platform`](../native/src/platform/) | 按目标编译的桌面更新、macOS 集成、Apple iCloud 适配和 iOS 启动入口 |
| [`native/ios`](../native/ios/) | iOS Swift / C++ 入口、工程规格、资源、权限及原生 UI 检查 |
| [`native/plugins/motion-mobile`](../native/plugins/motion-mobile/) | Android 系统文件选择器、iOS 分享、移动端打印与生命周期、iCloud 元数据桥接 |

Rust 后端以 `main.rs → lib.rs → app.rs` 启动，`app.rs` 集中注册状态、插件和 IPC 命令。`shared/storage/` 管理本地资料库与工作区事务，`shared/sync/` 管理云同步、共用对象校验及服务商协议，`platform/` 隔离平台专属功能。COS / S3 的配置、网络传输和命令分别位于 `shared/sync/object_storage/` 的独立模块；新增服务商应复用 `shared/sync/keys.rs`，避免依赖其他服务商的实现。内部模块保持私有，仅公开启动入口和必要的 crate 内接口。

共享业务放在 `frontend/src/shared/` 和 Rust `shared/` 中，平台系统调用放在 `frontend/src/platform/`、Rust `platform/` 或原生插件中。共享界面按能力调用适配器，不复制一套移动编辑器。各平台复用相同的数据格式；平台发布流程不改变同步协议。

桌面设置、macOS 独立关于窗口与移动端关于页统一复用 `AppInformation`，包括平台对应版本、bitlap 维护者信息、GPL 许可、第三方声明、隐私与帮助。`HelpGuide` 提供同一份中英文离线帮助，设置页和关于窗口共用。行为变化时同时核对帮助、`docs/usage.md` 和 `docs/sync.md`；不要把仅本机保存、交给 iCloud、完整同步或物理清理混为一个状态；普通跨空间移动不能记为永久删除。平台容器只处理窗口或页面布局；外链统一通过 `platform/links.ts` 调用系统浏览器。

`scripts/desktop.mjs` 通过 Tauri 的 `TAURI_APP_PATH` 指定原生工程，通过 `TAURI_FRONTEND_PATH` 指定运行 npm 构建命令的仓库根目录。请使用 `npm run desktop -- …`，避免依赖默认目录发现。Vite 根据模式分别输出根目录的 `dist/`、`dist-ios/`、`dist-android/` 和商店渠道的 `dist-macos-store/`。移动端脚本、CI 和发布脚本同样使用 `native/`，生成工程不手工维护。

新增界面语言时，在 `frontend/src/shared/i18n/locales` 添加翻译文件，并在 `frontend/src/shared/i18n/locale.ts` 注册。语言状态与解析不依赖 React，组件通过 `index.ts` 订阅；系统语言变化和同源窗口的语言变更会更新界面。仅保留 `starter` 标记的初始示例随语言切换，首次用户编辑后移除标记，不再重写内容。使用 `npm run test:i18n` 验证默认语言、持久选择及跨语言资料库行为。

## 后端约束

- `SAVE_LOCK` 串行化进程内保存、迁移和附件访问；配置目录的文件锁另行限制多进程使用同一配置。
- 直装桌面版通过系统文档目录定位 `Motion/library`，移动端使用私有沙盒。macOS 正式渠道从本进程签名解析 App Group，用于商店版默认库、直装版旧库迁移和跨渠道排他锁。`local/channels.rs` 在锁内维护 `motion/channels.json`，只记录版本、两端的目录指向、主题与语言。两端路径一致时跟踪迁移，不同时保留各自选择。启动确认前不加载空间。接入已有库不执行目录复制，商店版的授权书签只写入沙盒配置。调试资料独立存放。`local.rs` 选择路径，`library_copy.rs` 暂存并校验完整副本，`library_migration.rs` 比对中断后遗留的副本，并续接旧版未完成的归档事务。新迁移在副本落盘后才持久切换路径，保留源库。系统文稿可能由云盘同步，与 Motion 的 `Documents/sync-v1` 相互独立。
- 单文件先写同目录临时文件，再通过重命名替换，避免读到写入中间态；这不等同于已经执行 `fsync` 的断电持久性保证。
- 跨空间移动先比较两个空间的快照，再写恢复日志并应用两份新内容。读写空间前重放未完成日志，防止只提交一侧。
- COS / S3 请求使用配置快照，不跨网络等待持有配置互斥锁；前端携带的目标标识必须与当前配置匹配。
- 同步对象键按白名单格式校验，内容寻址对象通过 SHA-256 校验。列表缺项、对象缺失和桶不存在需要分别处理。
- iCloud 使用系统文件协调，并区分账户作用域；设备版本记录和不可变快照沿用共享同步协议。
- 桌面更新的版本提示与安装验证分开，安装时重新检查版本、HTTPS 地址和更新签名。

修改这些约束时，同时更新中文注释和相应文档，说明失败、恢复与并发行为。

## iCloud 签名

**开发和发布配置：** 在 Apple Developer 后台为应用启用 iCloud，并关联对应容器。构建时使用本机钥匙串中的 Developer ID 签名身份，将匹配的描述文件放在 `native/.signing/Motion.provisionprofile`，由 iCloud 专用配置嵌入应用。该目录已加入 Git 忽略规则；账号、团队信息、证书和签名私钥不应写入公开文档。

```sh
# 构建带 iCloud 权限和 Developer ID 签名的应用
npm run desktop:icloud

# 本机验证时可构建调试版应用包
npm run desktop:icloud -- --debug --bundles app
```

新开发机器需先导入对应签名证书及私钥到钥匙串，并从 Apple Developer 后台下载与应用匹配的描述文件，放到 `native/.signing/Motion.provisionprofile`。若使用其他开发团队，应同时修改 Bundle ID、容器 ID、签名身份以及 `Entitlements.icloud.plist` 中的团队和应用标识，并重新生成匹配的描述文件。

默认开发构建不具备 iCloud 权限。DMG 正式发布 CI 会从 Secrets 加载 Developer ID、匹配的描述文件与团队 API 密钥，生成权限并完成 Apple 公证；macOS 商店渠道使用独立的商店签名与沙盒配置。不使用普通 Apple 账户密码，具体配置见[签名与公证](releases.md#macos-签名与公证)及[商店渠道](macos-testflight.md)。上线前需要用登录同一 Apple 账户的设备验证上传、下载、离线恢复、账户退出及冲突保留；跨平台支持范围见[云同步](sync.md)。

## 维护

- [贡献指南与 PR 约定](../CONTRIBUTING.md)
- [统一版本与发布](releases.md)
- [依赖许可清单生成脚本](../scripts/generate-notices.mjs)：安装依赖后运行 `npm run notices:generate`，更新离线第三方许可说明。

### 同步删除的维护约定

- `frontend/src/shared/sync/deletions.ts` 负责内容指纹及删除标记的合并与校验；同目录的 `recover-deleted-space.ts` 负责文档恢复、引用重映射和幂等插入，平台代码不重复实现。
- 空间删除标记与目录一起提交；文档永久删除标记与工作区快照一起提交。不要先删资料再单独写标记。
- 删除标记长期保留。协议 v2 让旧客户端拒绝同步，不能通过忽略未知字段来兼容删除语义。
- 涉及删除的修改须验证离线设备、新设备、缺失基线、并发编辑、恢复保存失败及上传失败重试；默认空间始终不可删除。

## macOS 商店渠道

见 [macOS TestFlight](macos-testflight.md)。`macos-app-store` Cargo feature 隔离沙盒和更新能力，搭配 `tauri.appstore.conf.json` 及 `macos-store` 前端模式构建；不能混用普通桌面前端产物。默认构建仍启用 `desktop-updater`，商店构建通过 `-- --no-default-features` 排除安装器依赖。
