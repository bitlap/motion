<p align="center"><img src="./logo.png" width="96" height="96" alt="Motion logo"></p>
<h1 align="center">Motion</h1>
<p align="center">An open-source, local-first knowledge base</p>

<p align="center">
  <a href="./README.md">简体中文</a> ·
  <a href="#download">Download</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#features">Features</a> ·
  <a href="#development">Development</a> ·
  <a href="#license">GPL-3.0</a>
</p>

Motion keeps your documents, notes, and project materials on your devices. Import Notion exports, organize pages into workspaces, and optionally sync between desktop devices using Tencent Cloud COS or your own S3-compatible storage.

## Screenshots

| Light | Dark |
| --- | --- |
| [![Motion workspace in light mode on macOS](./docs/images/motion-light.png)](./docs/images/motion-light.png) | [![Motion workspace in dark mode on macOS](./docs/images/motion-dark.png)](./docs/images/motion-dark.png) |

## Download

Get the latest installers and SHA-256 checksums from [GitHub Releases](https://github.com/bitlap/motion/releases/latest). Choose `macos-arm64.dmg` for Apple silicon, `macos-x64.dmg` for Intel Macs, or `windows-x64.exe` for Windows.

## Features

- **Workspaces and a page tree** organize projects, search page and database content, reorder pages by dragging, and move them between workspaces.
- **Tabs** keep independent back and forward history. On macOS, hold **⌘** and click a page link to open it in a background tab.
- **Block editing** supports Markdown shortcuts, text colors, columns, a page outline, and syntax-highlighted code blocks.
- **Databases** include table, board, and calendar views, with field-based filtering and sorting.
- **Import and export** accepts Notion ZIP, Markdown, and CSV files and exports a workspace with its attachments as a ZIP.
- **Optional cloud sync** uses a private bucket for documents, databases, and attachments. If versions conflict, you can keep both.
- **Language** switch between Simplified Chinese and English in **Settings → General → Language**.

## Development

Install Node.js 20.19+ or 22.12+ and npm. For macOS desktop development, install stable Rust and the Xcode Command Line Tools. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for other desktop platforms.

```sh
git clone https://github.com/bitlap/motion.git
cd motion
npm ci
```

Run the desktop client on macOS.

```sh
npm run desktop -- dev
```

Run the web client.

```sh
npm run dev
```

Open [127.0.0.1:1420](http://127.0.0.1:1420/). The web client stores the library in the browser. Use ZIP import and export to move a workspace between web and desktop.

### Build and test

```sh
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

Build a local macOS debug app.

```sh
npm run desktop -- build --debug --bundles app
```

The bundle is at `src-tauri/target/debug/bundle/macos/Motion.app`. To sign the debug build for local use, run `codesign --force --sign - src-tauri/target/debug/bundle/macos/Motion.app`.

### Publish in-app updates

Use `npm run desktop -- signer generate` to generate the Tauri updater keys. In GitHub Actions, set the public key as the `MOTION_UPDATER_PUBLIC_KEY` variable. Set the private key and its password as the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets. Back up the private key and password securely and use the same key for future releases.

The release workflow publishes signed macOS and Windows update packages and a `latest.json` manifest. Users of older versions need to install one release that includes the public key before receiving in-app updates.

### Project layout

| Path | Contents |
| --- | --- |
| [`src/workspace`](./src/workspace/) | Workspaces, page tree, tabs, and settings |
| [`src/editor`](./src/editor/) | Documents, block editor, code blocks, and outline |
| [`src/database`](./src/database/) | Table, board, and calendar views |
| [`src/data`](./src/data/) | Data model, persistence, import, and backup |
| [`src/sync`](./src/sync/) | Cloud storage, sync, and conflict handling |
| [`src/i18n`](./src/i18n/) | Interface language files and locale selection |
| [`src/ui`](./src/ui/) | Shared components, themes, and styles |
| [`src-tauri`](./src-tauri/) | Desktop shell, local storage, and object storage requests |

To add an interface language, add a catalog under `src/i18n/locales` and register it in `src/i18n/index.ts`.

## Importing from Notion

1. Export from Notion as **Markdown & CSV** and include subpages.
2. In Motion, select the destination workspace and open **Import and export** in the lower-left corner.
3. Choose the ZIP, review the pages, attachments, and warnings in the preview, then confirm the import.

Re-importing a page keeps the existing local content. CSV database records and their subpages are supported. Recreate formulas, relations, and view settings manually.

## Local storage and cloud sync

The desktop client stores its data directory and theme in `.motion/settings.json` in your home directory. Documents, workspace metadata, and attachments live in the `library` folder within the selected directory. The default is `~/Documents/motion` on macOS, `motion` under the system Documents folder on Windows, and `motion` under the XDG Documents directory on Linux.

To change the location, open **Settings → General**. Motion copies the library to the new directory and keeps a copy at the original location. Use **Import and export** when you want a ZIP backup of the current workspace.

To sync, open **Settings → S3 Cloud Sync** and choose a provider. Saving activates the selected provider. Use the same provider, bucket, region, and prefix on each device. Credentials are kept in memory for the current app session.

- **Tencent Cloud COS** requires the full bucket name with APPID, a region, a prefix, and access keys. Private buckets need `cos:GetBucket`, plus `cos:GetObject`, `cos:HeadObject`, and `cos:PutObject` for the sync prefix.
- **Custom S3** requires an endpoint, bucket, signing region, prefix, and access keys. The endpoint can include a port or a proxy path. Path-style addressing is the default, and virtual-hosted addressing is available. Private buckets need `s3:ListBucket`, plus `s3:GetObject` and `s3:PutObject` for the sync prefix.

**Test connection** checks whether Motion can list the sync directory. On first sync, the starter workspace can receive existing cloud data. To keep both copies after a conflict, choose **Keep both and continue**.

## Contributing

Open an [issue](https://github.com/bitlap/motion/issues) or a [pull request](https://github.com/bitlap/motion/pulls). Include your platform, app version, and steps to reproduce when reporting a bug. Screenshots are welcome for interface changes.

## License

Motion is distributed under the [GNU General Public License v3.0](./LICENSE). Its SPDX identifier is `GPL-3.0-only`.
