<p align="center"><img src="./logo.png" width="96" height="96" alt="Motion logo"></p>
<h1 align="center">Motion</h1>
<p align="center">An open-source, local-first knowledge workspace</p>
<p align="center"><a href="https://bitlap.org/motion/en/">Website</a> · <a href="./README.md">简体中文</a> · <a href="https://github.com/bitlap/motion/releases/latest">Download</a> · <a href="./docs/README.md">Documentation</a> · <a href="https://bitlap.org/motion/privacy/en.html">Privacy Policy</a></p>
<p align="center">
  <a href="https://github.com/bitlap/motion/releases/latest"><img src="https://img.shields.io/github/v/release/bitlap/motion?style=flat" alt="Latest release"></a>
  <a href="#download"><img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20iOS%20%7C%20Android-64748b?style=flat" alt="Supported platforms: macOS, Windows, iOS, Android"></a>
  <a href="https://github.com/bitlap/motion/actions/workflows/ci.yml"><img src="https://github.com/bitlap/motion/actions/workflows/ci.yml/badge.svg?branch=master" alt="CI"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-blue.svg" alt="GPL-3.0-only"></a>
</p>

Motion brings documents, spreadsheets, databases, and whiteboards into one workspace. Import from Notion or Feishu. For existing Notion imports, [preview repairs](./docs/usage.md#修复已导入的-notion-页面) before applying them to preserve edits made in Motion. Your library stays on your device, with optional sync via iCloud, Tencent Cloud COS, or S3-compatible storage.

## Download

| Platform | Availability |
| --- | --- |
| macOS · Apple silicon | [Latest release](https://github.com/bitlap/motion/releases/latest) — `macos-arm64.dmg` |
| macOS · Intel | [Latest release](https://github.com/bitlap/motion/releases/latest) — `macos-x64.dmg` |
| Windows · x64 | [Latest release](https://github.com/bitlap/motion/releases/latest) — `windows-x64.exe` |
| iPhone / iPad · iOS 16.4+ | [Build from source](./docs/ios.md); TestFlight is invitation-only; no public installation link |
| Android · ARM64 | [Latest release](https://github.com/bitlap/motion/releases/latest) — `android-arm64.apk` · [Installation and verification](./docs/android.md) |

macOS, Windows and Android installers share a GitHub Release. iOS builds are distributed through TestFlight. GitHub desktop updates are available in **Settings → General → Software update**. See [desktop checksums](https://github.com/bitlap/motion/releases/latest/download/SHA256SUMS.txt) and the [release guide](./docs/releases.md).

Switching from an Android debug build? Export each workspace to a backup outside the app before uninstalling it. Subsequent signed releases support in-place updates.

Mac and iOS TestFlight builds are invitation-only. Some versions ship only on GitHub. See the [release notes](https://github.com/bitlap/motion/releases) for availability.

macOS DMG installers use Developer ID signing and Apple notarization, including iCloud entitlements. Windows supports COS / S3. See the [development guide](./docs/development.md#icloud-签名) for signing your own builds.

## Features

- Write with Markdown shortcuts, nested lists, equations, columns, and page outlines. Edit across paragraphs and crop, caption, or preview images.
- Give [code blocks](./docs/usage.md#代码块) a title, choose a language for syntax highlighting, wrap long lines, and adjust the height. You can copy the full code even when the block is collapsed.
- Select a range by dragging or with Shift + arrow keys, copy and paste cells, and insert rows or columns. Spreadsheet pages support CSV import and export. Import an `.xlsx` file from Excel or Feishu to create a page for each worksheet.
- Choose **Multidimensional table** to create a database. You can embed it in a document and switch between table, board, and calendar views.
- Enable [Web access](./docs/usage.md#web-访问) in the direct Mac download or Windows app to edit your desktop library from a browser. Changes transfer incrementally and unsaved edits retry on reconnect. Web access is off by default.
- Organize tasks with lists, due dates, priorities, tags, and subtasks. Link a checkbox to edit it from either the document or the task list.
- On Mac, enable the menu bar calendar and clipboard history in Extensions. Turn on task reminders separately in Settings → Notifications.
- Whiteboards with shapes, sticky notes, images, drawing, and connectors.
- Workspaces, page trees, tabs, search, and page history.
- Notion and Feishu import, Markdown / PDF export, and ZIP backups.
- Optional cloud sync: iCloud on signed macOS / iOS apps; COS / S3 on native apps.
- English and Simplified Chinese interfaces that follow the system language by default, with light and dark themes.

## Screenshots

Explore a set of field notes, a project board and a whiteboard in Motion. These [screenshots](./docs/images/app-store/manifest.json) use the English interface and sample data.

**Mac**

| Turn ideas into knowledge | Move projects forward | Make your thinking visible |
| --- | --- | --- |
| [<img src="./docs/images/app-store/macos/en-US/01-document.png" width="280" alt="Turn ideas into knowledge">](./docs/images/app-store/macos/en-US/01-document.png) | [<img src="./docs/images/app-store/macos/en-US/02-database.png" width="280" alt="Move projects forward">](./docs/images/app-store/macos/en-US/02-database.png) | [<img src="./docs/images/app-store/macos/en-US/03-whiteboard.png" width="280" alt="Make your thinking visible">](./docs/images/app-store/macos/en-US/03-whiteboard.png) |

**iOS · iPhone**

| Turn ideas into knowledge | Move projects forward | Make your thinking visible |
| --- | --- | --- |
| [<img src="./docs/images/app-store/ios/en-US/01-document.png" width="220" alt="Turn ideas into knowledge">](./docs/images/app-store/ios/en-US/01-document.png) | [<img src="./docs/images/app-store/ios/en-US/02-database.png" width="220" alt="Move projects forward">](./docs/images/app-store/ios/en-US/02-database.png) | [<img src="./docs/images/app-store/ios/en-US/03-whiteboard.png" width="220" alt="Make your thinking visible">](./docs/images/app-store/ios/en-US/03-whiteboard.png) |

The Mac screenshots show the shared desktop interface in a browser. The iOS screenshots were captured in the iPhone Simulator. See [how the screenshots are made](./docs/app-store-screenshots.md).

## Quick start

Install Node.js 24, npm, Rust stable, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
git clone https://github.com/bitlap/motion.git
cd motion
npm ci
npm run desktop -- dev
```

The development window hot-reloads React and CSS changes. Rust changes trigger a rebuild and restart. Regular desktop debug builds can use `MOTION_DEV_PROFILE_DIR` for separate settings and a separate library; Android, iOS and macOS store builds use their system-managed sandboxes.

For a browser preview, run `npm run dev`. See the [iOS guide](./docs/ios.md) or [Android guide](./docs/android.md) for mobile builds.

## Documentation

Desktop and mobile apps include a bilingual offline guide in **Settings → Help**. See the [sync guide (Chinese)](./docs/sync.md) for deletion propagation, conflicts, upgrade requirements, and the scope of unreleased changes.

Detailed guides are currently written in Chinese.

- [Usage and backups](./docs/usage.md)
- [Cloud sync](./docs/sync.md)
- [Development and architecture](./docs/development.md)
- [iOS development](./docs/ios.md)
- [Android development](./docs/android.md)
- [macOS TestFlight and App Sandbox](./docs/macos-testflight.md)
- [Unified versions and releases](./docs/releases.md)

## Contributing

Bug reports and pull requests are welcome. Read the [contribution guide](./CONTRIBUTING.md) for development checks, Chinese code comments, and PR conventions. Maintained by [bitlap](https://github.com/bitlap) and [contributors](https://github.com/bitlap/motion/graphs/contributors).

## License

[GNU General Public License v3.0](./LICENSE), SPDX: `GPL-3.0-only`. The app's About page includes the full license and third-party notices.
