<p align="center"><img src="./logo.png" width="96" height="96" alt="Motion logo"></p>
<h1 align="center">Motion</h1>
<p align="center">An open-source, local-first knowledge workspace</p>
<p align="center"><a href="./README.zh-CN.md">简体中文</a> · <a href="https://github.com/bitlap/motion/releases/latest">Download</a> · <a href="./docs/README.md">Documentation</a></p>

Motion brings documents, databases, and whiteboards into one workspace. Your library stays on your device, with optional iCloud, Tencent Cloud COS, or S3-compatible sync.

## Download

| Platform | Availability |
| --- | --- |
| macOS · Apple silicon | [Latest release](https://github.com/bitlap/motion/releases/latest) — `macos-arm64.dmg` |
| macOS · Intel | [Latest release](https://github.com/bitlap/motion/releases/latest) — `macos-x64.dmg` |
| Windows · x64 | [Latest release](https://github.com/bitlap/motion/releases/latest) — `windows-x64.exe` |
| iPhone / iPad · iOS 16.4+ | [Build from source](./docs/ios.md); no public TestFlight or App Store link yet |

Desktop and iOS have separate versions and release channels. Desktop updates are available in **Settings → General → Software update**. See [checksums](https://github.com/bitlap/motion/releases/latest/download/SHA256SUMS.txt) and the [release guide](./docs/releases.md).

## Features

- Block editor with Markdown shortcuts, code highlighting, columns, and page outlines.
- Databases with table, board, and calendar views.
- Whiteboards with shapes, sticky notes, images, drawing, and connectors.
- Workspaces, page trees, tabs, search, and page history.
- Notion and Feishu import, Markdown / PDF export, and ZIP backups.
- Optional cloud sync: iCloud on signed macOS / iOS apps; COS / S3 on native apps.
- English and Simplified Chinese interfaces, with light and dark themes.

## Screenshots

| Light | Dark |
| --- | --- |
| [![Motion in light mode on macOS](./docs/images/motion-light.png)](./docs/images/motion-light.png) | [![Motion in dark mode on macOS](./docs/images/motion-dark.png)](./docs/images/motion-dark.png) |

## Quick start

Install Node.js 24, npm, Rust stable, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
git clone https://github.com/bitlap/motion.git
cd motion
npm ci
npm run desktop -- dev
```

For a browser preview, run `npm run dev`. For iPhone and iPad, follow the [iOS guide](./docs/ios.md).

## Documentation

Detailed guides are currently written in Chinese.

- [Usage and backups](./docs/usage.md)
- [Cloud sync](./docs/sync.md)
- [Development and architecture](./docs/development.md)
- [iOS development](./docs/ios.md)
- [Independent desktop and iOS releases](./docs/releases.md)

## Contributing

Bug reports and pull requests are welcome. Read the [contribution guide](./CONTRIBUTING.md) for development checks, Chinese code comments, and PR conventions. Maintained by [bitlap](https://github.com/bitlap) and [contributors](https://github.com/bitlap/motion/graphs/contributors).

## License

[GNU General Public License v3.0](./LICENSE), SPDX: `GPL-3.0-only`. The app's About page includes the full license and third-party notices.
