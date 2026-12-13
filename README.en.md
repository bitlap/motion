<p align="center"><img src="./logo.png" width="96" height="96" alt="Motion logo"></p>
<h1 align="center">Motion</h1>
<p align="center">An open-source, local-first knowledge workspace</p>
<p align="center"><a href="./README.md">简体中文</a> · <a href="https://github.com/bitlap/motion/releases/latest">Download</a> · <a href="./docs/README.md">Documentation</a></p>
<p align="center">
  <a href="https://github.com/bitlap/motion/releases/latest"><img src="https://img.shields.io/github/v/release/bitlap/motion?style=flat" alt="Latest release"></a>
  <a href="#download"><img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20iOS-64748b?style=flat" alt="Supported platforms: macOS, Windows, iOS"></a>
  <a href="https://github.com/bitlap/motion/actions/workflows/ci.yml"><img src="https://github.com/bitlap/motion/actions/workflows/ci.yml/badge.svg?branch=master" alt="CI"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-blue.svg" alt="GPL-3.0-only"></a>
</p>

Motion brings documents, databases, and whiteboards into one workspace. Your library stays on your device, with optional iCloud, Tencent Cloud COS, or S3-compatible sync.

## Download

| Platform | Availability |
| --- | --- |
| macOS · Apple silicon | [Latest release](https://github.com/bitlap/motion/releases/latest) — `macos-arm64.dmg` |
| macOS · Intel | [Latest release](https://github.com/bitlap/motion/releases/latest) — `macos-x64.dmg` |
| Windows · x64 | [Latest release](https://github.com/bitlap/motion/releases/latest) — `windows-x64.exe` |
| iPhone / iPad · iOS 16.4+ | [Build from source](./docs/ios.md); TestFlight is invitation-only; no public installation link |

All platforms share one version and GitHub Release, with separate installers; iOS is distributed through TestFlight. GitHub desktop updates are available in **Settings → General → Software update**. See [checksums](https://github.com/bitlap/motion/releases/latest/download/SHA256SUMS.txt) and the [release guide](./docs/releases.md).

Native macOS TestFlight support is being integrated; see the [store channel guide](./docs/macos-testflight.md) (Chinese).

macOS DMG installers use Developer ID signing and Apple notarization, including iCloud entitlements. Windows supports COS / S3. See the [development guide](./docs/development.md#icloud-签名) for signing your own builds.

## Features

- Block editor with Markdown shortcuts, code highlighting, columns, page outlines, and image cropping, captions, and previews.
- Select a range by dragging or with Shift + arrow keys, copy and paste cells, and insert rows or columns. Spreadsheet pages support CSV import and export. Import an `.xlsx` file from Excel or Feishu to create a page for each worksheet.
- Multidimensional tables with table, board, and calendar views that can be embedded and edited in a document.
- Whiteboards with shapes, sticky notes, images, drawing, and connectors.
- Workspaces, page trees, tabs, search, and page history.
- Notion and Feishu import, Markdown / PDF export, and ZIP backups.
- Optional cloud sync: iCloud on signed macOS / iOS apps; COS / S3 on native apps.
- English and Simplified Chinese interfaces that follow the system language by default, with light and dark themes.

## Screenshots

**Desktop · light theme**

Desktop layout captured from the browser preview with demo data. See the [screenshot manifest](./docs/images/desktop/manifest.json) for the source and dimensions.

| Document editor | Database board | Whiteboard |
| --- | --- | --- |
| [<img src="./docs/images/desktop/desktop-document.jpg" width="280" alt="Document editor">](./docs/images/desktop/desktop-document.jpg) | [<img src="./docs/images/desktop/desktop-database.jpg" width="280" alt="Database board">](./docs/images/desktop/desktop-database.jpg) | [<img src="./docs/images/desktop/desktop-whiteboard.jpg" width="280" alt="Whiteboard">](./docs/images/desktop/desktop-whiteboard.jpg) |

**Mobile · iOS · light theme**

Real iPhone simulator screenshots with demo data. The [screenshot manifest](./docs/images/ios/manifest.json) records the capture date and original dimensions.

| Document editor | Database board | Whiteboard |
| --- | --- | --- |
| [<img src="./docs/images/ios/iphone-document.png" width="220" alt="iOS document editor">](./docs/images/ios/iphone-document.png) | [<img src="./docs/images/ios/iphone-database.png" width="220" alt="iOS database board">](./docs/images/ios/iphone-database.png) | [<img src="./docs/images/ios/iphone-whiteboard.png" width="220" alt="iOS whiteboard">](./docs/images/ios/iphone-whiteboard.png) |

## Quick start

Install Node.js 24, npm, Rust stable, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
git clone https://github.com/bitlap/motion.git
cd motion
npm ci
npm run desktop -- dev
```

The development window hot-reloads React and CSS changes. Rust changes trigger a rebuild and restart. Set `MOTION_DEV_PROFILE_DIR` to give the debug app its own settings and library.

For a browser preview, run `npm run dev`. For iPhone and iPad, follow the [iOS guide](./docs/ios.md).

## Documentation

Desktop and iOS include a bilingual offline guide in **Settings → Help**. See the [sync guide (Chinese)](./docs/sync.md) for deletion propagation, conflicts, upgrade requirements, and the scope of unreleased changes.

Detailed guides are currently written in Chinese.

- [Usage and backups](./docs/usage.md)
- [Cloud sync](./docs/sync.md)
- [Development and architecture](./docs/development.md)
- [iOS development](./docs/ios.md)
- [Unified versions and releases](./docs/releases.md)

## Contributing

Bug reports and pull requests are welcome. Read the [contribution guide](./CONTRIBUTING.md) for development checks, Chinese code comments, and PR conventions. Maintained by [bitlap](https://github.com/bitlap) and [contributors](https://github.com/bitlap/motion/graphs/contributors).

## License

[GNU General Public License v3.0](./LICENSE), SPDX: `GPL-3.0-only`. The app's About page includes the full license and third-party notices.
