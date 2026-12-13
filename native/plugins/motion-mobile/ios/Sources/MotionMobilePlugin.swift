import Tauri
import UIKit
import WebKit

private struct ShareArgs: Decodable { let path: String }
private struct URLArgs: Decodable { let url: String }
private struct CloudArgs: Decodable { let root: String }
private struct ThemeArgs: Decodable { let theme: String }

final class MotionMobilePlugin: Plugin {
    private weak var webview: WKWebView?
    private var viewportOffsetObserver: NSKeyValueObservation?
    private var presenting = false
    private var saveTask = UIBackgroundTaskIdentifier.invalid
    private var cloudListings: [UUID: CloudHeadListing] = [:]
    private var lifecycleObservers: [NSObjectProtocol] = []

    override func load(webview: WKWebView) {
        self.webview = webview
        // 键盘展开后，WebKit 即使在 overflow:hidden 下仍允许拖动整个可视视口。
        // 锁住原生外层滚动；正文、目录、弹窗及表格使用各自的内部滚动容器。
        webview.scrollView.isScrollEnabled = false
        webview.scrollView.bounces = false
        webview.scrollView.alwaysBounceVertical = false
        webview.scrollView.alwaysBounceHorizontal = false
        webview.scrollView.contentInsetAdjustmentBehavior = .never
        // isScrollEnabled 仅禁止手势；聚焦嵌套表单时 WebKit 仍会主动移动外层。
        // 外层始终停在原点，键盘避让由 visualViewport 和内部滚动容器负责。
        viewportOffsetObserver = webview.scrollView.observe(\.contentOffset, options: [.new]) { scrollView, _ in
            if scrollView.contentOffset != .zero {
                scrollView.setContentOffset(.zero, animated: false)
            }
        }
        // 原生通知先于页面被冻结；前端据此提交尚未写入的编辑。
        for (name, state) in [(UIScene.willDeactivateNotification, "inactive"),
                              (UIScene.didActivateNotification, "active")] {
            lifecycleObservers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                guard let self = self else { return }
                if state == "inactive" && self.saveTask == .invalid {
                    self.saveTask = UIApplication.shared.beginBackgroundTask(withName: "MotionSave") { [weak self] in self?.endSaveTask() }
                }
                if state == "active" { self.endSaveTask() }
                self.trigger("lifecycle", data: ["state": state])
            })
        }
    }

    deinit { lifecycleObservers.forEach(NotificationCenter.default.removeObserver) }

    private func endSaveTask() {
        guard saveTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(saveTask)
        saveTask = .invalid
    }

    @objc func safeArea(_ invoke: Invoke) {
        DispatchQueue.main.async {
            let insets = self.webview?.safeAreaInsets ?? self.manager.viewController?.view.safeAreaInsets ?? .zero
            invoke.resolve(["top": insets.top, "right": insets.right, "bottom": insets.bottom, "left": insets.left])
        }
    }

    @objc func setTheme(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(ThemeArgs.self)
        let style: UIUserInterfaceStyle
        switch args.theme {
        case "system": style = .unspecified
        case "light": style = .light
        case "dark": style = .dark
        default: invoke.reject("主题设置无效"); return
        }
        DispatchQueue.main.async {
            // 设置窗口外观，让状态栏和随后弹出的系统面板使用同一主题。
            let controller = self.manager.viewController
            controller?.view.window?.overrideUserInterfaceStyle = style
            controller?.overrideUserInterfaceStyle = style
            self.webview?.overrideUserInterfaceStyle = style
            controller?.setNeedsStatusBarAppearanceUpdate()
            invoke.resolve()
        }
    }

    @objc func finishSave(_ invoke: Invoke) {
        DispatchQueue.main.async { self.endSaveTask(); invoke.resolve() }
    }

    @objc func shareFile(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(ShareArgs.self)
        DispatchQueue.main.async {
            guard !self.presenting, let host = self.manager.viewController else {
                invoke.reject("请先关闭当前系统面板"); return
            }
            // 先收起键盘，让系统按完整窗口计算分享面板，避免沿用编辑时的可视区域。
            self.webview?.endEditing(true)
            self.presenting = true
            let sheet = UIActivityViewController(activityItems: [URL(fileURLWithPath: args.path)], applicationActivities: nil)
            // iPhone 由系统选择分享面板的呈现方式；iPad 需要显式提供浮窗锚点。
            if UIDevice.current.userInterfaceIdiom == .pad {
                sheet.modalPresentationStyle = .popover
                if let popover = sheet.popoverPresentationController {
                    popover.sourceView = host.view
                    popover.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 1, height: 1)
                    popover.permittedArrowDirections = []
                }
            }
            sheet.completionWithItemsHandler = { _, completed, _, error in
                self.presenting = false
                if let error = error { invoke.reject(error.localizedDescription) }
                else { invoke.resolve(["shared": completed]) }
            }
            host.present(sheet, animated: true)
        }
    }

    @objc func printDocument(_ invoke: Invoke) {
        DispatchQueue.main.async {
            guard !self.presenting, let webview = self.webview, UIPrintInteractionController.isPrintingAvailable else {
                invoke.reject("当前无法打印"); return
            }
            self.presenting = true
            let controller = UIPrintInteractionController.shared
            let info = UIPrintInfo(dictionary: nil)
            info.jobName = "Motion"
            info.outputType = .general
            controller.printInfo = info
            controller.printFormatter = webview.viewPrintFormatter()
            let completion: UIPrintInteractionController.CompletionHandler = { _, _, error in
                self.presenting = false
                if let error = error { invoke.reject(error.localizedDescription) } else { invoke.resolve() }
            }
            if UIDevice.current.userInterfaceIdiom == .pad {
                controller.present(from: CGRect(x: webview.bounds.midX, y: webview.bounds.midY, width: 1, height: 1), in: webview, animated: true, completionHandler: completion)
            } else {
                controller.present(animated: true, completionHandler: completion)
            }
        }
    }

    @objc func cloudHeads(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(CloudArgs.self)
        DispatchQueue.main.async {
            let id = UUID()
            let listing = CloudHeadListing { result in
                self.cloudListings.removeValue(forKey: id)
                switch result {
                case .success(let keys): invoke.resolve(keys)
                case .failure(let error): invoke.reject(error.localizedDescription)
                }
            }
            self.cloudListings[id] = listing
            listing.start(root: args.root)
        }
    }

    @objc func openURL(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(URLArgs.self)
        guard let url = URL(string: args.url), url.scheme == "https" else { invoke.reject("链接无效"); return }
        DispatchQueue.main.async {
            UIApplication.shared.open(url, options: [:]) { success in
                if success { invoke.resolve() } else { invoke.reject("无法打开链接") }
            }
        }
    }
}

@_cdecl("init_plugin_motion_mobile")
public func initPlugin() -> Plugin { MotionMobilePlugin() }

// iOS 上未下载的云文档必须通过 NSMetadataQuery 发现。
private final class CloudHeadListing {
    private let query = NSMetadataQuery()
    private var observer: NSObjectProtocol?
    private var timeout: DispatchWorkItem?
    private var completion: ((Result<[String], Error>) -> Void)?

    init(completion: @escaping (Result<[String], Error>) -> Void) { self.completion = completion }

    func start(root path: String) {
        // 容器查找与账户校验已由 Rust 在后台线程完成。
        let root = URL(fileURLWithPath: path).standardizedFileURL.path + "/"
        query.searchScopes = [NSMetadataQueryUbiquitousDocumentsScope]
        query.predicate = NSPredicate(format: "%K LIKE %@", NSMetadataItemFSNameKey, "*.json")
        observer = NotificationCenter.default.addObserver(forName: .NSMetadataQueryDidFinishGathering, object: query, queue: .main) { [weak self] _ in
            guard let self = self else { return }
            self.query.disableUpdates()
            let keys = self.query.results.compactMap { item -> String? in
                guard let item = item as? NSMetadataItem, let url = item.value(forAttribute: NSMetadataItemURLKey) as? URL else { return nil }
                let path = url.standardizedFileURL.path
                guard path.hasPrefix(root) else { return nil }
                return String(path.dropFirst(root.count))
            }
            self.finish(.success(Array(Set(keys)).sorted()))
        }
        let task = DispatchWorkItem { [weak self] in
            self?.finish(.failure(NSError(domain: "Motion", code: 2, userInfo: [NSLocalizedDescriptionKey: "iCloud 文件列表准备超时，请稍后重试"])))
        }
        timeout = task
        DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: task)
        if !query.start() {
            finish(.failure(NSError(domain: "Motion", code: 3, userInfo: [NSLocalizedDescriptionKey: "无法查询 iCloud 文件"])))
        }
    }

    private func finish(_ result: Result<[String], Error>) {
        query.stop()
        if let observer = observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
        timeout?.cancel()
        let callback = completion
        completion = nil
        callback?(result)
    }
}
