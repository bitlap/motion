<p align="center"><img src="./logo.png" width="96" height="96" alt="Motion logo"></p>
<h1 align="center">Motion</h1>
<p align="center">An open-source, local-first knowledge base</p>

<p align="center">
  <a href="./README.md">简体中文</a> ·
  <a href="#download">Download</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#features">Features</a> ·
  <a href="#importing-from-notion-or-feishu">Import</a> ·
  <a href="#development">Development</a> ·
  <a href="#license">GPL-3.0</a>
</p>

Motion keeps your documents, notes, and project materials on your devices. Import from Notion or Feishu, organize documents and whiteboards in workspaces, and optionally sync between desktop devices using iCloud on macOS or your own Tencent Cloud COS or S3-compatible storage.

## Screenshots

| Light | Dark |
| --- | --- |
| [![Motion workspace in light mode on macOS](./docs/images/motion-light.png)](./docs/images/motion-light.png) | [![Motion workspace in dark mode on macOS](./docs/images/motion-dark.png)](./docs/images/motion-dark.png) |

## Download

Choose the installer for your device on the latest release page. [Latest release](https://github.com/bitlap/motion/releases/latest) · [SHA-256 checksums](https://github.com/bitlap/motion/releases/latest/download/SHA256SUMS.txt)

| Platform | Installer filename suffix |
| --- | --- |
| macOS · Apple silicon | `macos-arm64.dmg` |
| macOS · Intel | `macos-x64.dmg` |
| Windows · x64 | `windows-x64.exe` |

Check for updates under **Settings → General → Software update**. On macOS, you can also use **Motion → Check for Updates…**. If an older version only offers **Open release page**, install the latest desktop release once to enable in-app updates.

## Features

- **Document editing** supports Markdown shortcuts, columns, text colors, an outline, and syntax highlighting. Type `/` to insert headings, tables, code blocks, or whiteboards. Collapse sections under headings, press Enter to continue a list, and click a callout icon to change it.
- **Whiteboards** include shapes, sticky notes, images, freehand drawing, and connectors. Align, distribute, or group selected objects, and export to PNG or SVG.
- **Workspaces and tabs** let you reorder the page tree and move pages between workspaces. Each tab keeps its own back and forward history. On macOS, hold `⌘` and click a page link to open it in a background tab.
- **Cross-workspace search** uses `⌘K` or `Ctrl+K` to find titles, document text, and database content. Use `⌘F` or `Ctrl+F` to search the current page.
- **Page history and export** let you compare or restore earlier versions under **Document summary → Page history** in the page menu. The menu also offers **Export Markdown** and **Export PDF**. Markdown exports with attachments come as a ZIP.
- **Databases** include table, board, and calendar views with field-based filtering and sorting.
- **Local import and backup** support Notion exports, Feishu Markdown, and Motion ZIP backups of a workspace and its attachments.
- **Optional cloud sync** uses iCloud on signed macOS builds or your private COS or S3-compatible bucket for documents, databases, and attachments. If versions conflict, you can keep both.
- **Interface language** can be set to Simplified Chinese or English under **Settings → General → Language**.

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
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

`npm run build` runs the iCloud adapter and configuration checks on macOS before type checking and bundling. Run `npm run test:icloud` to execute those checks separately; other platforms do not load or run iCloud tests. Windows hides the iCloud option and does not compile or register the iCloud backend commands; COS / S3 remain available.

Build a local macOS debug app.

```sh
npm run desktop -- build --debug --bundles app
```

The bundle is at `src-tauri/target/debug/bundle/macos/Motion.app`. To sign the debug build for local use, run `codesign --force --sign - src-tauri/target/debug/bundle/macos/Motion.app`. This ad-hoc signature cannot access iCloud; use the dedicated signed build described below to verify iCloud.

### Publish in-app updates

Use `npm run desktop -- signer generate` to generate the Tauri updater keys. In GitHub Actions, set the public key as the `MOTION_UPDATER_PUBLIC_KEY` variable. Set the private key and its password as the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets. Back up the private key and password securely and use the same key for future releases.

Pushes to `master` run desktop CI. To publish, set the same project version in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`, then push the matching `vX.Y.Z` tag. The release workflow uploads Apple silicon, Intel Mac, and Windows x64 installers, signed update packages, and a `latest.json` manifest.

### Project layout

| Path | Contents |
| --- | --- |
| [`src/workspace`](./src/workspace/) | Workspaces, page tree, tabs, search, page history, and settings |
| [`src/editor`](./src/editor/) | Document editing, code blocks, outline, and whiteboards |
| [`src/database`](./src/database/) | Table, board, and calendar views |
| [`src/data`](./src/data/) | Data model, persistence, import, and backup |
| [`src/sync`](./src/sync/) | Cloud storage, sync, and conflict handling |
| [`src/i18n`](./src/i18n/) | Interface language files and locale selection |
| [`src/ui`](./src/ui/) | Shared components, themes, and styles |
| [`src-tauri`](./src-tauri/) | Desktop shell, local storage, and object storage requests |

The Rust backend starts through `main.rs → lib.rs → app.rs`; `app.rs` registers state, plugins, and IPC commands. `storage/` owns the local library and workspace transactions, `sync/` owns cloud adapters, shared object validation, and provider protocols, and `platform/` isolates platform-specific integration. COS / S3 configuration, HTTP transport, and commands live in separate `sync/object_storage/` modules. New providers should reuse `sync/keys.rs` without depending on another provider. Internal modules remain private, exposing only startup and the required crate-local interfaces.

To add an interface language, add a catalog under `src/i18n/locales` and register it in `src/i18n/index.ts`.

## Importing from Notion or Feishu

1. In Motion, select the destination workspace and open **Import and export** in the lower-left corner.
2. For Notion, export a **Markdown & CSV** ZIP with subpages and choose **Notion, Markdown, or Motion backup** in Motion. For Feishu, choose **Feishu Markdown** and select a `.md` file or a ZIP with attachments.
3. Review the pages, attachments, and links in the preview before confirming the import.

Re-importing a page keeps the existing local content. Notion database imports support CSV records and their subpages. Recreate formulas, relations, and view settings manually.

## Local storage and cloud sync

The desktop client stores its data directory and theme in `.motion/settings.json` in your home directory. Documents, workspace metadata, and attachments live in the `library` folder within the selected directory. The default is `~/Documents/motion` on macOS, `motion` under the system Documents folder on Windows, and `motion` under the XDG Documents directory on Linux.

To change the location, open **Settings → General**. Motion copies the library to the new directory and keeps a copy at the original location. Use **Import and export** to create a ZIP backup of the current workspace. Restoring a Motion backup replaces the contents of the selected workspace.

### iCloud (native macOS app)

Choose **Settings → Cloud Sync → iCloud → Connect iCloud**. Sign in to your system Apple Account, enable iCloud Drive, and allow Motion to use iCloud. No access keys are needed. Automatic sync is enabled by default and the connection survives app restarts. Disconnecting does not delete local or cloud data.

Motion retains an offline library and syncs snapshots, project spaces, and attachments with the existing conflict handling. “Saved to iCloud Drive” means the files are handed to the OS; it does not confirm upload or delivery to another device. An Apple Account change pauses syncing until you reconnect.

This implementation targets the native macOS app. Connect iCloud on Macs signed in to the same Apple Account to use the same cloud data. iPhone support is deferred until a native app is available.

Enable iCloud for the app in Apple Developer and associate its container. Run `npm run desktop:icloud` to use the iCloud configuration, or add `-- --debug --bundles app` for local verification. The build uses a Developer ID signing identity from the local keychain and embeds the matching profile from `src-tauri/.signing/Motion.provisionprofile`. The signing directory is ignored by Git. Keep account details, team information, certificates, and signing private keys out of public documentation.

On another development machine, install the matching signing identity and download this profile from Apple Developer into that local path. A different developer team must update the Bundle ID, container ID, signing identity, and team/application entitlements and generate its own matching profile. Default development and ad-hoc CI builds do not have iCloud access. Public distribution also requires notarization using suitable notarization credentials. Verify delivery, offline recovery, account changes, and conflicts on two signed-in Macs before release.

### COS / S3

To sync, open **Settings → Cloud Sync** and choose a provider. Saving activates the selected provider. Use the same provider, bucket, region, and prefix on each device. Credentials are kept in memory for the current app session.

- **Tencent Cloud COS** requires the full bucket name with APPID, a region, a prefix, and access keys. Private buckets need `cos:GetBucket`, plus `cos:GetObject`, `cos:HeadObject`, and `cos:PutObject` for the sync prefix.
- **Custom S3** requires an endpoint, bucket, signing region, prefix, and access keys. The endpoint can include a port or a proxy path. Path-style addressing is the default, and virtual-hosted addressing is available. Private buckets need `s3:ListBucket`, plus `s3:GetObject` and `s3:PutObject` for the sync prefix.

**Test connection** checks whether Motion can list the sync directory. On first sync, the starter workspace can receive existing cloud data. To keep both copies after a conflict, choose **Keep both and continue**.

## Contributing

Open an [issue](https://github.com/bitlap/motion/issues) or a [pull request](https://github.com/bitlap/motion/pulls). Include your platform, app version, and steps to reproduce when reporting a bug. Screenshots are welcome for interface changes.

## License

Motion is distributed under the [GNU General Public License v3.0](./LICENSE). Its SPDX identifier is `GPL-3.0-only`.
