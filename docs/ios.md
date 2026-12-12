# iOS 开发与验证

Motion 的 iOS 版使用 Tauri、React 和 Rust，最低支持 iOS 16.4，覆盖 iPhone 和 iPad。文档编辑、代码块、表格、数据库视图、画板、搜索、空间管理、回收站、历史版本及备份格式与桌面端共用实现。

## 平台适配

| 桌面能力 | iOS 对应行为 |
| --- | --- |
| 本地资料库 | 应用私有沙盒目录；重启时由系统解析路径 |
| 数据目录迁移 | 由系统管理；通过导入和导出转移资料 |
| 导出 Markdown、备份及画板图片 | 系统分享面板，可存储到文件或其他应用；取消不报告成功 |
| 页面打印 | iOS 系统打印面板，复用页面打印样式与图片 |
| iCloud | 共用现有容器、快照和冲突协议；通过元数据查询发现未下载文件 |
| COS / S3 | 共用 Rust 网络实现；凭据保持当前进程内有效 |
| 关闭前保存 | 编辑时自动保存，失活时提交待写入内容，并申请短时后台收尾 |
| 自动同步 | 启动、网络恢复、前台定时检查及回到前台时检查；不承诺无限后台执行 |
| 检查更新 | 使用 TestFlight / App Store 渠道（尚未公开）；不注册桌面安装器更新 |
| 关于与许可 | 设置 → 关于 Motion；含版本、作者、源代码、反馈、隐私、帮助、完整 GPL 与第三方许可 |

原生构建显式使用 Rust stable 对应的编译器，避免 Xcode 或 Homebrew 的 PATH 改写让编译器与已安装目标不一致。

最低系统版本与现有编辑器依赖的 WebKit 能力对齐，包括容器查询、动态视口与颜色混合。iOS 构建显式以 Safari 16.4 为目标。

操作系统和能力由构建目标识别，避免 iPad 的 Mac 浏览器标识误触发桌面菜单。手机使用安全区域、可视视口和系统键盘高度；目录操作提供明确按钮，保留桌面菜单中的移动、复制和删除能力。

## 小屏交互

宽度不超过 640px 时，目录使用约占屏幕 46% 宽度的左侧抽屉，保留右侧页面上下文；宽度不超过 360px 时铺满屏幕。可点击遮罩、关闭按钮或选中页面返回编辑区。侧栏配色随浅色／深色主题切换，与正文背景区分。图标选择使用内容自适应的底部面板。手机月历一屏展示完整一周，点按日期可新增记录。数据库和白板的主要按钮保留至少 44px 触控高度；白板缩放、颜色和选区工具分行显示，避免窄屏重叠。切换主题时同步 UIKit 的窗口外观，影响状态栏和系统分享等面板；跟随系统时清除原生外观覆盖。打开搜索、设置、导入导出或回收站会关闭目录，避免多层浮窗。原生 dialog 负责焦点约束和关闭后的焦点恢复，背景内容不能误操作。

设置、搜索和历史等复杂任务占用整页；新建、移动及页面操作采用底部面板。标题与关闭入口保持可见，表单按钮支持触控，长列表可以滚动。手机打开面板时不自动聚焦表单，点选后才弹出键盘或系统选择器；面板高度随可视视口调整。历史版本在小屏上改为横向列表，预览区使用完整宽度。iPad 分屏按窗口宽度自动切换，桌面布局保持原有方式。

## 构建

安装完整 Xcode 并完成首次启动、许可和 iOS 模拟器运行时安装。安装 Node.js、Rust 稳定版与 XcodeGen。可用 `brew install xcodegen` 或从 XcodeGen 官方发行页安装。

```sh
npm ci
rustup target add --toolchain stable aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
npm run ios:init
npm run ios:build -- --simulator
xcrun simctl list devices available
npm run ios:dev -- --device=SIMULATOR_UDID
npm run ios:test -- --device=SIMULATOR_UDID
```

iOS 营销版本由 `native/tauri.ios.conf.json` 的 `version` 提供，必须与桌面和仓库的统一版本一致；关于页、Tauri 和 Info.plist 显示相同的纯数字版本。

`ios:init` 从 `native/ios/project.yml` 生成 `native/gen/apple/motion.xcodeproj`。原生插件通过 Cargo 和 Swift Package 构建，不需要 CocoaPods。`ios:build` 调用标准 `xcodebuild`，在编译阶段链接 Rust 静态库。模拟器产物位于 `native/target/ios/Build/Products/Debug-iphonesimulator/Motion.app`。开发命令使用打包后的前端资源，修改后重新执行即可。iOS 前端独立输出到 `dist-ios/`，桌面仍使用 `dist/`，避免两种构建互相覆盖。构建号可通过 `MOTION_BUILD_NUMBER` 配置。

真机构建先在本机配置 `APPLE_DEVELOPMENT_TEAM`，再执行 `npm run ios:build`。`--debug` 可生成真机调试构建，`--no-sign` 仅用于编译检查，生成的未签名应用不能直接安装到设备。`npm run ios:archive` 可生成真机归档。分平台 CI、分发签名、`vX.Y.Z` 标签与 IPA 发布见 [统一发布说明](releases.md)；仅推送统一版本标签才构建 IPA 并上传 App Store Connect / TestFlight，普通 PR 和手动运行只检查构建；不自动提交商店审核。

## iCloud 与签名

为 iOS 应用关联 `iCloud.org.bitlap.motion` 容器，使用与应用权限匹配的 iOS 描述文件。macOS 的 Developer ID 描述文件不能用于 iOS。团队前缀由 Xcode 展开，工程模板不包含具体团队信息。模拟器的账户和 iCloud 状态不代表真机授权结果。

未登录或切换 Apple 账户时暂停同步；每次原生访问校验账户，元数据查询完成后再次检查身份。列表查询超时明确报错，不将未准备好的列表当作空库。云文件读取继续使用文件协调器和系统下载机制，用户资料库始终保留本地副本。

## 应用说明与隐私

使用系统文件选择器、相机或照片导入内容时，只在用户主动操作时请求相应能力。导出经过系统分享面板；临时导出文件在面板结束后清理。隐私清单位于 `native/ios/Resources/PrivacyInfo.xcprivacy`，权限用途提供中文和英文说明。

关于页的项目许可来自根目录 `LICENSE`。第三方声明由 `npm run notices:generate` 根据安装的 npm 运行依赖和 Cargo 元数据生成，保留上游许可及版权文本；更新依赖后应重新生成并审查。GPL 授权范围和无担保条款以许可证原文为准。

## 验证

- 本地与桌面回归：`npm run build`、`cargo test --locked --manifest-path native/Cargo.toml`。
- 移动能力隔离：`npm run test:mobile`，覆盖 iPhone、iPad 的 Mac 标识、Windows 和浏览器。
- 原生编译：iOS 模拟器构建与 ARM 真机目标编译，确保桌面菜单和更新插件未进入移动构建。
- UI 测试：后台保存后重启恢复、Markdown 系统分享面板、设置、作者和许可说明、云同步入口及顶部安全区域；在专用模拟器执行，不使用个人资料库。
- 真机发布前：中文输入及选区、软键盘、附件和大备份导入导出、画板触控、系统打印、后台保存、进程终止后恢复。
- iCloud 发布前：iPhone 与 Mac 双向同步、未下载文件、离线恢复、账户切换和并发冲突。

模拟器构建通过不等同于双设备同步和商店分发验证完成，应分别记录实际测试结果。

历史验证结果另见 [2026-12-12 记录](validation/ios-2026-12-12.md)。

## 调试启动兼容

iOS 保留 Tauri 的 `start_app` C 入口及 panic 边界，直接进入应用启动逻辑，不安装上游存在递归风险的 stdout/stderr 重定向；日志继续由 Xcode 和系统接管，避免与 `OS_ACTIVITY_DT_MODE` 日志镜像形成死锁。UI 测试显式携带该变量验证启动与重新启动。参见 [Tauri 上游问题 #16482](https://github.com/tauri-apps/tauri/issues/16482)。

## 图标与语言

iOS 图标从与桌面界面共用的 `frontend/public/motion.svg` 生成，保持紫色底和白色 Motion 标记，移除背景预绘圆角和 Alpha 通道；iOS 负责应用系统遮罩。`npm run icons:ios` 更新所有 iPhone、iPad 与 App Store 图标，iOS 初始化和构建时也会自动执行，避免品牌源图与打包资源不一致。

应用声明英文与简体中文本地化；系统权限提示由对应 `InfoPlist.strings` 提供。共享界面首次启动跟随系统语言，手动选择及恢复跟随系统的规则见 [语言与外观](usage.md#语言与外观)。
