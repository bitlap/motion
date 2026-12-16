# README 与商店展示图

参考 iAssets 的真实界面搭配价值标题版式：浅色背景、Motion 紫色强调、功能标题与一句说明。iOS、Mac 各三张，顺序为知识整理、项目推进、画板梳理。简体中文与英文各一套，共 12 张。

README 直接引用 `docs/images/app-store/{ios,macos}/{zh-Hans,en-US}/` 中的 PNG，App Store Connect 上传这些相同文件。不要再单独制作另一套 README 图片。

## 来源与尺寸

| 平台 | 输出尺寸 | 原始素材 |
| --- | --- | --- |
| iOS · iPhone | 1206 × 2622 | `docs/images/ios/iphone-*.png`，真实 iPhone 模拟器 |
| Mac | 2560 × 1600 | `docs/images/desktop/desktop-*.jpg`，共享前端的桌面布局浏览器预览 |

原始截图保留，展示图对截图整体缩放并添加边框、阴影与说明，不重绘界面或裁切内容。中文原图放在表中路径，英文原图放在对应的 `en-US/` 子目录。标题、应用界面、页面名称、示例正文和画板文字都应与目标语言一致。官网与展示图共用这些原图。Mac 来源不是原生 macOS 窗口截图。

输出为不透明 PNG。尺寸依据 [Apple 截屏规范](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/)。当前 1206 × 2622 素材对应灵动岛 iPhone 的中等屏幕槽位，不能代替必填的大屏 iPhone 截图；上架前还需补齐对应素材。应用支持 iPad，也需独立采集符合其规格的界面，不能用手机截图拉伸替代。现有图片及边界检查不代表已满足完整的商店截图要求。

## 再生成

文案在 `scripts/app-store/screenshots.json`，版式在 `scripts/app-store/screenshot.html`。需本机 Google Chrome 和 Playwright；可以安装到临时工具目录，无需修改应用依赖：

```sh
motion_screenshot_tools="$(mktemp -d "${TMPDIR:-/tmp}/motion-marketing-tools.XXXXXX")"
npm install --prefix "$motion_screenshot_tools" playwright --no-audit --no-fund
node scripts/render-app-store-screenshots.mjs "$motion_screenshot_tools"
```

生成脚本检查标题、说明、截图的边界和重叠，并输出 [manifest.json](images/app-store/manifest.json)，记录尺寸、原始来源、文案和版式检查结果。变更后仍需逐张查看成图。

上传时选择对应平台与本地化语言，按 `01`、`02`、`03` 顺序上传并保存版本资料。仅更新商店素材，不提交审核或发布应用。

## 上传记录

2026-12-13 已上传至 Motion（App ID `6846366200`）的 iOS 1.0.0 与 macOS 1.0.3 草稿版本；简体中文、英语（美国）每个平台各 3 张，顺序与本清单一致。截屏上传后由 App Store Connect 自动保存，未提交审核或发布。

2026-12-16 已替换上述两个草稿中的 6 张英文截图。逐张核对文件校验值和顺序，确认中文截图未变。此次只更新展示素材，未送审。
