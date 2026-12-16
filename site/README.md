# Motion 产品官网

- 自动选择语言：https://bitlap.org/motion/
- 简体中文：https://bitlap.org/motion/?lang=zh-CN
- 英文：https://bitlap.org/motion/en/

参考 iAssets 的简洁首屏、真实界面与折叠功能介绍，使用 Motion 的紫色配色。明暗主题跟随系统，并适配手机、平板及桌面。功能、下载渠道及限制应与项目 README 保持一致。

## 语言选择

首页按浏览器偏好顺序匹配中文和英文。各种中文地区和文字标签都显示简体中文，没有匹配项时显示英文，与应用保持一致。只有点击右上角的语言链接才会把选择写入当前浏览器的 `localStorage`（键为 `motion-site-language`）。之后访问首页优先使用该选择，清除站点数据后恢复自动选择。

直接打开指定语言的链接只影响本次访问。自动跳转和手动切换均保留其他查询参数和页内锚点。浏览器禁用本地存储时仍能手动切换，但无法记住选择。禁用 JavaScript 时首页显示中文，英文链接仍可用。

## 本地开发

构建和静态检查只需 Python 3.9+ 标准库。语言行为测试使用 Node.js 内置测试工具，无需安装应用依赖。

```sh
python3 site/build.py --base https://bitlap.org/motion/
python3 site/check.py
node --test site/language.test.mjs
python3 -m http.server 8766 --bind 127.0.0.1 --directory dist-site
```

打开 http://127.0.0.1:8766/ 和 http://127.0.0.1:8766/en/ 。修改后重新构建并刷新浏览器。

- `copy.json`：中英文案，语言键必须完整且非空。
- `language.js`：构建时内联到页面头部，在渲染前决定是否跳转。
- `style.css`：响应式布局、系统明暗主题及减少动态效果支持。
- `build.py`：生成页面、canonical、hreflang、站点地图与 robots.txt。
- `check.py`：检查站内链接、图片、语言、下载入口及部署内容边界。

复用 `docs/images/desktop/` 和 `docs/images/ios/` 的真实演示截图与 `logo.png`。桌面截图是共享前端的桌面布局预览，手机截图来自 iPhone 模拟器；英文页面从各自的 `en-US/` 目录取图，界面和示例资料都使用英文。不包含真实用户资料，不重绘应用界面。目前生成站点小于 1 MiB，无第三方脚本、字体、分析或 Cookie 依赖。

上线前应检查 320、390、768 和 1440 像素宽度、明暗主题、键盘焦点、中英切换与各功能折叠面板；静态检查不替代浏览器视觉检查。

## 部署

仓库 **Settings → Pages → Source** 使用 **GitHub Actions**。组织站点的 `bitlap.org` 域名由现有组织配置管理，本仓库无需添加 CNAME 或修改 DNS。

`.github/workflows/pages.yml` 在官网源码、源截图或工作流变更时构建；PR 只检查，合并到 `master` 后发布，也可手动重新部署。只上传专用 `dist-site/`，不上传仓库、应用构建、签名配置或本机文件。部署 job 单独授予 `pages: write` 与 `id-token: write`，不使用 Apple 或应用发布凭据，不创建版本标签或安装包。

官网发布不受应用版本标签限制，应用的安装包与 TestFlight 仍沿用各自标签发布流程。下载链接指向 GitHub 最新 Release，避免官网固定到旧版本。iOS 和 macOS TestFlight 仅限受邀成员，不能用 App Store 或虚构的公开 TestFlight 链接替代。

如更换域名或仓库路径，应同时修改工作流的 `--base`、中英文 README 官网入口及本文地址，再重新部署，核对 canonical、hreflang 和 sitemap。

## 应用隐私政策

正文只维护在 [中文 Markdown](privacy/PRIVACY.md) 和 [英文 Markdown](privacy/PRIVACY.en.md)。修改政策时同步核对两种语言的适用范围、更新及生效日期。迁移或样式调整不改变政策日期。`privacy.py` 使用标题、日期、引言、摘要和分节正文生成静态页面，支持段落、列表、加粗及 HTTPS 链接。两页复用首页导航、页脚和主题，按章节自动生成桌面侧栏和移动端折叠目录。隐私页无需脚本，按访问地址显示指定语言。

App Store Connect 的应用信息和 TestFlight 测试信息均使用官网地址。iOS 和 macOS 共用同一条应用记录。

| 语言 | 隐私政策网址 |
| --- | --- |
| 简体中文（zh-Hans） | [中文隐私政策](https://bitlap.org/motion/privacy/) |
| 英文（en-US） | [English Privacy Policy](https://bitlap.org/motion/privacy/en.html) |

隐私政策随 Motion 官网发布。部署后核对两个网址均直接返回 HTTP 200，检查正文、样式及语言切换。若网址变更，同步更新并回读 App Store Connect 的两组本地化信息。
