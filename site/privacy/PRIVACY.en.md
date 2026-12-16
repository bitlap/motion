# Privacy Policy

Last updated: December 12, 2026 · Effective: December 12, 2026

Motion is an open-source, local-first knowledge workspace. This policy applies to the official Motion desktop and iOS apps maintained by bitlap and open-source contributors. It explains how we handle your data and how you can manage it.

Your documents are stored on your device by default. Cloud sync is optional. If you enable it, relevant data is sent to the iCloud, Tencent Cloud COS, or S3-compatible storage service you select. We do not sell your personal information through Motion or use advertising tracking SDKs.

## 1. Data We Process

To provide editing, search, backup, and sync features, Motion processes and stores the documents, databases, whiteboards, project spaces, attachments, and page history you create or import on your device. It also stores interface preferences, sync settings, and sync status. The browser preview stores relevant data in local browser storage.

Basic editing does not require a Motion account. We do not operate a Motion account service or a content server that centrally collects your documents. By default, document content is not sent to project maintainers. The current official apps do not integrate third-party analytics SDKs that upload usage activity or crash reports to maintainers, and do not track your activity across other apps or websites for advertising.

## 2. Optional Cloud Sync and Backup


- **iCloud:** In signed builds that support this feature, Motion uses Apple iCloud to sync project spaces, documents, attachments, and related data after you connect iCloud. Apple processes this data under its terms and privacy policy. Motion does not ask you to enter your Apple Account password.
- **Tencent Cloud COS or S3-compatible storage:** After you supply a bucket, region, service endpoint, directory prefix, and access credentials, Motion sends connection tests and sync requests directly to the service you configure. That service processes the relevant content, object identifiers, and request information. Access keys and session tokens are used only for authorized requests within the current app process and must be entered again after you quit the app.
- **Exports and backups:** You can export or back up data to a location you choose. If that location is managed by a system backup service, cloud drive, or another app, copies are also handled according to that service's settings.

Sync providers may process your IP address, request times, and technical information needed to provide the service. Retention periods and storage regions depend on your chosen service and account settings. Disconnecting sync or turning off automatic sync does not automatically delete existing local or cloud copies.

## 3. Other Network Activity and Third-Party Services

When the desktop app checks for new versions or downloads updates, it connects to GitHub and its download infrastructure. These requests do not contain your document text. The service provider may receive network information such as your IP address, request headers, the release file requested, or platform information.

Loading remote images in documents may send requests directly to the image host, providing it with your IP address and the requested resource address. When you open an external link, the destination website or app handles data under its own privacy policy.

When you install or update Motion through TestFlight or the App Store, or participate in testing, Apple may process testing, diagnostic, or distribution information according to your system settings and the applicable terms. Test feedback you choose to submit may also be shared with the developer.

Relevant policies: [Apple Privacy Policy](https://www.apple.com/legal/privacy/en-ww/), [Tencent Cloud Privacy Policy](https://www.tencentcloud.com/document/product/301/17345), and [GitHub General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). For custom S3 services, consult the relevant operator's policy.

## 4. Permissions and Data Security

Motion accesses files and import or export locations you choose, and uses the system capabilities needed for features you enable. You can manage app permissions and iCloud access in system settings.

Enable a device passcode, system updates, and appropriate disk protection, keep backups safe, and configure private access and the minimum necessary permissions for object storage. We recommend HTTPS endpoints. HTTP endpoints supported by custom S3 settings do not encrypt data in transit. Motion does not promise additional end-to-end encryption for local files or synced content; cloud protection depends on your selected service and configuration.

## 5. Sharing, Disclosure, and Feedback

We do not sell or rent your personal information. Apart from data transfers needed for sync, updates, or other actions you choose, Motion does not proactively transmit your local document content to project maintainers.

If you submit an issue, screenshot, log, or other feedback, the relevant platform and maintainers process what you submit to communicate with you, investigate problems, and improve Motion. GitHub Issues is public. Do not upload access keys, private documents, or other sensitive information there. We use, retain, or disclose information actually received by maintainers only as needed to handle feedback or as required by applicable law.

## 6. Retention, Export, and Deletion

You can use export and backup features to keep your own copies, and manage local data by deleting content, clearing app data, or using options provided by your operating system. Copies may remain in page history, backups, sync snapshots, other devices, or system backups. Deleting the current page does not mean these copies are immediately erased.

To stop uploads, first turn off automatic sync or disconnect the service. To completely remove cloud data, delete the relevant data through iCloud or your object storage provider and check other devices and backups. Uninstalling Motion does not automatically remove data in the cloud, export folders, or system backups. Maintainers cannot access or delete data stored only on your devices or in cloud accounts you manage.

## 7. Children's Privacy

Motion is not intended to collect children's personal information. Minors should use features such as online sync with guidance from a parent or guardian. If you believe feedback submitted to maintainers contains a minor's personal information that should not be retained, contact us using the channel below.

## 8. Policy Updates

We may update this policy as features change and will show the updated date on this page. We will announce material changes to data handling through the app, release notes, or project pages. Where consent is legally required, we will obtain it before the relevant processing begins.

## 9. Contact Us

If you have questions about this policy or how Motion handles data, contact the maintainers through the [Motion issue tracker](https://github.com/bitlap/motion/issues). Describe only the information necessary to explain your question, and do not include sensitive personal information in public feedback.
