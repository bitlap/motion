# Motion 发布检查清单

发布前同时核对官网、共享功能、平台适配与实际分发渠道。参考 [iAssets 发布清单](https://github.com/bitlap/iAssets/blob/master/RELEASE_CHECKLIST.md)，按 Motion 的多平台流程执行。具体构建、签名与配置见[发布指南](docs/releases.md)。仅修改网站或文档时不扩大为应用发布。

## 范围与证据

- 确认目标版本、平台、源码完整 SHA，以及本次是官网更新、GitHub Release、TestFlight 上传还是商店正式发布。所有平台共用版本和唯一 `vX.Y.Z` 标签。
- 检查相对上一版的全部差异，包括直接提交；版本文件、依赖锁、发布说明及实际产物一致。已公开或已被 Apple 接收的标签不移动，已发布产物不覆盖。
- 每次在 `docs/validation/` 单独记录日期、源码、命令、退出结果和远端链接。状态使用「通过、失败、未验证、不适用」，不能沿用上次结果。
- 已发现的数据安全、启动或分发缺陷先修复并复查。自动化、模拟器、真机、上传受理和可安装分别记录，不互相替代。

## 官网与产品说明

- [ ] 对照拟发布差异、当前公开安装包与[平台能力表](docs/platform-support.md)，检查中英文官网、README、帮助、更新说明、下载及隐私链接。仍准确时记录无需修改的原因；预览、内测与待审功能注明可用范围。
- [ ] 核对文档、普通表格、多维表格、画板、导入导出、同步、备份和帮助的描述，明确 iCloud 仅限 Apple、桌面更新器仅限直接分发桌面版，TestFlight 仅限受邀成员等限制。
- [ ] 官网变更运行 `python3 site/build.py`、`python3 site/check.py`，按[维护说明](site/README.md)检查手机/平板/桌面、明暗主题、语言、截图、折叠面板、焦点与溢出。只改网页不运行 npm 应用构建、Rust、APK、IPA 或签名。
- [ ] 合并后核对独立 Pages 部署成功，并从公网回读中英文页面、资源、canonical、hreflang 和站点地图。只合并代码不等于已部署。

## 自动检查与平台适配

按实际改动选取检查；完整应用发布前应覆盖所有受影响平台。纯官网/文档提交只运行范围检查和官网任务。混合改动取所有路径的并集，未知路径不跳过应用检查。

| 范围 | 检查与通过条件 |
| --- | --- |
| 共享前端 | `npm run build`、`npm run test:i18n`、`npm run test:editor`；另以 Vite 的 `ios`、`android`、`macos-store` 模式构建，检查各平台能力开关与资源。 |
| 桌面与共享 Rust | `cargo test --workspace --locked --manifest-path native/Cargo.toml`，包含移动插件的独立单元测试；macOS / Windows runner 结果分别记录。 |
| macOS 商店 | `cargo check --locked --lib --no-default-features --features macos-app-store --manifest-path native/Cargo.toml`；正式标签另构建 Universal、校验沙盒/签名与安装包权限。 |
| iOS | CI 检查 ARM64 Rust 库；签名归档阶段编译 Swift/UIKit。按 [iOS 指南](docs/ios.md)验证键盘、分享、打印、后台保存和 iPhone/iPad 布局。 |
| Android | 前端与分块传输回归；标签阶段编译 Rust/Kotlin、生成 ARM64 APK，独立验签。按 [Android 指南](docs/android.md)验证文件选择器、系统返回、键盘、打印及覆盖升级。 |

- [ ] 共享核心场景逐项核对各端入口：编辑/列表/代码/公式、表格/数据库、画板、搜索/历史、空间删除/恢复、导入/导出、主题/语言、帮助/关于/许可。
- [ ] 涉及存储或同步时，用隔离资料检查旧库迁移、附件、离线恢复、删除传播、覆盖与冲突文档、账户/同步源切换及保存失败；多设备 iCloud 需真实设备验证，不用构建通过替代。
- [ ] 发布凭据只在对应 tag / Environment 读取，临时钥匙串与密钥清理成功；代码、公开文档与日志无账号、团队值或私钥。

## 分发与收尾

- [ ] 发布前运行 `node scripts/check-release.mjs desktop`、`node scripts/check-release.mjs ios`、`node scripts/check-release-notes.mjs`。自 1.0.6 起，发布说明应有非空且唯一的 macOS、Windows、iOS、Android 章节。已发布旧标签按当时渠道范围重跑。
- [ ] 标签指向已通过同一提交主分支 CI 的代码。三套发布前校验也构建检查官网；这只校验仓库源码，不代表官网已经公开部署或产品文案已人工核对。
- [ ] GitHub Release：Mac ARM64 / Intel DMG、Windows EXE、两份 Mac 更新归档、`latest.json` 与桌面校验清单齐全；Android 独立追加 APK / `.apk.sha256`，验证对应版本、签名和文件摘要。桌面发布成功不能代替 Android 完成。
- [ ] macOS DMG 检查 Developer ID、公证、装订、Gatekeeper 与 iCloud 权限。Windows 当前未配置系统代码签名，更新签名不等同于系统代码签名。
- [ ] iOS 与 macOS TestFlight 分别核对营销版本、实际构建号、签名、归档及上传日志。按当前约定，Apple 受理后结束，不等待处理或测试组可安装；需要安装时另行查询。不得将上传成功描述成已上架或已可安装。
- [ ] 核对中英文产品说明、测试重点、新功能与已知限制；后台实际保存与本地文件分别记录，不覆盖旧构建测试说明。商店正式送审/上架仅在对应任务中执行。
- [ ] 保留构建、签名、校验和上传证据，更新发布记录、中文 PR 和需要同步的文档；报告已完成阶段、网址/安装包及未验证项目。

## 记录模板

```markdown
# 发布检查：<版本 / 阶段 / 日期>

- 范围、源码完整 SHA、工具版本：
- tag / Release / CI / Pages / 上传证据：
- 官网：检查语言、当前公开版本、更新内容或无需更新的原因、部署提交。

| 项目 / 平台 | 状态 | 命令、用例、设备/语言及结果；未验证或不适用原因 |
| --- | --- | --- |
| | | |

- 发现的问题、修复提交与复查结果：
- 实际完成的外部操作：
- 待验证项目及后续安排：
```
