import XCTest

final class MotionUITests: XCTestCase {
    private func launchApp() -> XCUIApplication {
        let app = XCUIApplication(bundleIdentifier: "org.bitlap.motion")
        // 复现 Xcode 的日志镜像环境，验证入口不会陷入日志递归死锁。
        app.launchEnvironment["OS_ACTIVITY_DT_MODE"] = "YES"
        app.launchArguments = ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 30))
        XCTAssertFalse(app.staticTexts["无法打开资料库"].exists)
        return app
    }

    func testEditingSurvivesBackgroundAndRelaunch() {
        let app = launchApp()
        let field = app.textViews["页面标题"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 20))
        field.tap()
        let title = "iOS autosave " + String(UUID().uuidString.prefix(8))
        field.typeText(title)
        let edited = field.value as? String
        XCTAssertTrue(edited?.contains(title) == true)
        XCUIDevice.shared.press(.home)
        app.activate()
        app.terminate()
        app.launch()
        let restored = app.textViews["页面标题"].firstMatch
        XCTAssertTrue(restored.waitForExistence(timeout: 30))
        XCTAssertEqual(restored.value as? String, edited)
    }

    private func checkShareSheet(_ app: XCUIApplication, name: String) -> XCUIElement {
        let sheet = app.otherElements["ActivityListView"].firstMatch
        XCTAssertTrue(sheet.waitForExistence(timeout: 15), "应通过系统分享面板导出")
        XCTAssertGreaterThanOrEqual(sheet.frame.width, app.frame.width * 0.9, "iPhone 分享面板应使用屏幕宽度")
        XCTAssertGreaterThanOrEqual(sheet.frame.minX, 0)
        XCTAssertLessThanOrEqual(sheet.frame.maxX, app.frame.maxX + 1)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
        return sheet
    }

    func testMarkdownUsesSystemShareSheet() {
        let app = launchApp()
        let actions = app.buttons["页面操作"].firstMatch
        XCTAssertTrue(actions.waitForExistence(timeout: 20))
        actions.tap()
        app.descendants(matching: .any).matching(identifier: "导出").firstMatch.tap()
        app.buttons["导出 Markdown"].firstMatch.tap()
        let sheet = checkShareSheet(app, name: "iPhone Markdown 系统分享")
        // 取消不写入外部位置，也不把取消当作导出成功。
        sheet.swipeDown()
        XCTAssertTrue(sheet.waitForNonExistence(timeout: 10))
        // 取消后应清理临时文件和面板状态，允许再次导出。
        actions.tap()
        app.descendants(matching: .any).matching(identifier: "导出").firstMatch.tap()
        app.buttons["导出 Markdown"].firstMatch.tap()
        let reopened = checkShareSheet(app, name: "取消后再次分享 Markdown")
        reopened.swipeDown()
        XCTAssertTrue(reopened.waitForNonExistence(timeout: 10))
        app.terminate()
    }

    func testZipUsesSystemShareSheetFromArchivePanel() {
        let app = launchApp()
        let sidebar = app.buttons["展开侧栏"].firstMatch
        XCTAssertTrue(sidebar.waitForExistence(timeout: 20))
        sidebar.tap()
        app.buttons["导入与导出"].firstMatch.tap()
        let export = app.buttons["导出 ZIP"].firstMatch
        XCTAssertTrue(export.waitForExistence(timeout: 10))
        export.tap()
        let sheet = checkShareSheet(app, name: "导入导出面板内分享 ZIP")
        sheet.swipeDown()
        XCTAssertTrue(sheet.waitForNonExistence(timeout: 10))
        XCTAssertTrue(export.waitForExistence(timeout: 10))
        XCTAssertTrue(export.isEnabled)
        XCTAssertFalse(app.staticTexts["备份已导出。"].exists, "取消分享不能提示导出成功")
        app.terminate()
    }

    func testKeyboardDoesNotPanWorkspace() {
        let app = launchApp()
        func button(_ chinese: String, _ english: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format: "label IN %@", [chinese, english])).firstMatch
        }
        let sidebar = button("展开侧栏", "Expand sidebar")
        XCTAssertTrue(sidebar.waitForExistence(timeout: 20))
        sidebar.tap()
        button("新建页面", "New page").tap()
        button("创建页面", "Create page").tap()
        let title = app.textViews.matching(NSPredicate(format: "label IN %@", ["页面标题", "Page title"])).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        title.tap()
        title.typeText("Keyboard viewport")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        let original = sidebar.frame
        let titleX = title.frame.minX
        let web = app.webViews.firstMatch
        // 从无法内部滚动的工具栏开始，分别拖动两轴，不能把整个 WebView 带出屏幕。
        for offset in [CGVector(dx: 180, dy: 0), CGVector(dx: -180, dy: 0),
                       CGVector(dx: 0, dy: 180), CGVector(dx: 0, dy: -60)] {
            let start = web.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 200, dy: original.midY))
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(offset))
            XCTAssertEqual(sidebar.frame.minX, original.minX, accuracy: 2)
            XCTAssertEqual(sidebar.frame.minY, original.minY, accuracy: 2)
            XCTAssertEqual(title.frame.minX, titleX, accuracy: 2)
        }
        // 长标题仍应在正文容器内纵向滚动，不能因锁住原生外层而一起失效。
        title.tap()
        title.typeText(String(repeating: " long editable text", count: 18))
        let before = title.frame.minY
        let start = web.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 300, dy: 300))
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: 160)))
        XCTAssertGreaterThan(title.frame.minY, before + 20, "正文内部仍应能够滚动")
        XCTAssertEqual(sidebar.frame.minY, original.minY, accuracy: 2)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "键盘展开后外层固定且正文可滚动"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        // 收起键盘并打开整页搜索，再次输入，覆盖编辑器以外的输入入口。
        sidebar.tap()
        button("搜索页面", "Search pages").tap()
        let search = app.searchFields.matching(NSPredicate(format: "label IN %@", ["搜索资料库", "Search library"])).firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        search.tap()
        search.typeText("Keyboard")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        let searchBounds = search.frame
        let searchStart = web.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 250, dy: searchBounds.minY - 20))
        searchStart.press(forDuration: 0.05, thenDragTo: searchStart.withOffset(CGVector(dx: -150, dy: 100)))
        XCTAssertEqual(search.frame.minX, searchBounds.minX, accuracy: 2)
        XCTAssertEqual(search.frame.minY, searchBounds.minY, accuracy: 2)
        button("关闭", "Close").tap()
        XCTAssertTrue(search.waitForNonExistence(timeout: 10))
        XCTAssertGreaterThanOrEqual(sidebar.frame.minY, 44)
        app.terminate()
    }

    func testBodyKeyboardKeepsWorkspaceBounds() {
        let app = launchApp()
        func button(_ chinese: String, _ english: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format: "label IN %@", [chinese, english])).firstMatch
        }
        let sidebar = button("展开侧栏", "Expand sidebar")
        XCTAssertTrue(sidebar.waitForExistence(timeout: 20))
        sidebar.tap()
        button("新建页面", "New page").tap()
        button("创建页面", "Create page").tap()
        let bounds = sidebar.frame
        let title = app.textViews.matching(NSPredicate(format: "label IN %@", ["页面标题", "Page title"])).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        title.tap()
        title.typeText("Body keyboard\n")
        let editors = app.textViews.matching(NSPredicate(format: "label IN %@", ["编辑块", "Edit block"]))
        XCTAssertTrue(editors.firstMatch.waitForExistence(timeout: 10))
        // 跨块选区代理也暴露同名文本框；输入应落在可见的正文编辑器。
        guard let body = editors.allElementsBoundByIndex.first(where: { $0.frame.width > 20 && $0.frame.height > 10 && $0.isHittable }) else {
            XCTFail("未找到可见的正文编辑器")
            return
        }
        body.typeText(String(repeating: "Editable body text ", count: 15))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        let start = app.webViews.firstMatch.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 250, dy: bounds.midY))
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: -150, dy: 140)))
        XCTAssertEqual(sidebar.frame.minX, bounds.minX, accuracy: 2)
        XCTAssertEqual(sidebar.frame.minY, bounds.minY, accuracy: 2)
        XCTAssertEqual(sidebar.frame.width, bounds.width, accuracy: 2, "正文聚焦不能放大整个页面")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "正文输入与键盘边界"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        app.terminate()
    }

    func testSpaceDeletionSheetStaysAboveKeyboard() {
        let app = launchApp()
        // 模拟器可能保留手动选择的界面语言，不能只依赖启动时的系统语言。
        func button(_ chinese: String, _ english: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format: "label IN %@", [chinese, english])).firstMatch
        }
        func field(_ chinese: String) -> XCUIElement {
            app.textFields.matching(NSPredicate(format: "label IN %@", [chinese, "Workspace name"])).firstMatch
        }
        let sidebar = button("展开侧栏", "Expand sidebar")
        guard sidebar.waitForExistence(timeout: 20) else {
            XCTFail("工作区未出现：\(app.debugDescription)")
            return
        }
        func openSpaces() {
            let manage = button("切换或管理空间", "Switch or manage workspaces")
            if !manage.isHittable { sidebar.tap() }
            XCTAssertTrue(manage.waitForExistence(timeout: 10))
            manage.tap()
        }
        openSpaces()
        button("新建项目空间", "New workspace").tap()
        let name = "Keyboard Test " + String(UUID().uuidString.prefix(8))
        let createName = field("空间名称")
        XCTAssertTrue(createName.waitForExistence(timeout: 10))
        createName.tap()
        createName.typeText(name)
        button("创建空间", "Create workspace").tap()
        XCTAssertTrue(createName.waitForNonExistence(timeout: 10))

        openSpaces()
        let remove = button("删除项目空间 " + name, "Delete workspace " + name)
        XCTAssertTrue(remove.waitForExistence(timeout: 10))
        remove.tap()
        let confirmation = field("工作空间名称")
        XCTAssertTrue(confirmation.waitForExistence(timeout: 10))
        confirmation.tap()
        // 只输入部分名称，保持删除按钮禁用，不删除任何空间。
        confirmation.typeText("Keyboard")
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
        let heading = app.staticTexts.matching(NSPredicate(format: "label IN %@", ["删除项目空间", "Delete workspace"])).firstMatch
        let cancel = button("取消", "Cancel")
        let ready = NSPredicate { _, _ in
            heading.isHittable && confirmation.isHittable && cancel.isHittable &&
            heading.frame.minY >= 44 && confirmation.frame.maxY <= keyboard.frame.minY &&
            cancel.frame.maxY <= keyboard.frame.minY
        }
        expectation(for: ready, evaluatedWith: app)
        waitForExpectations(timeout: 10)
        let bounds = heading.frame
        let start = heading.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: -120, dy: -80)))
        XCTAssertEqual(heading.frame.minX, bounds.minX, accuracy: 2)
        XCTAssertEqual(heading.frame.minY, bounds.minY, accuracy: 2)
        XCTAssertLessThanOrEqual(cancel.frame.maxY, keyboard.frame.minY)
        XCTAssertFalse(button("删除空间", "Delete workspace").isEnabled)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "删除空间弹窗与软键盘"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        cancel.tap()
        XCTAssertTrue(confirmation.waitForNonExistence(timeout: 10))
        app.terminate()
    }

    func testSettingsLicensesAndCloudProviders() {
        let app = launchApp()
        let sidebar = app.buttons["展开侧栏"].firstMatch
        XCTAssertTrue(sidebar.waitForExistence(timeout: 20))
        XCTAssertGreaterThanOrEqual(sidebar.frame.minY, 44, "顶部按钮应位于系统状态栏下方")
        sidebar.tap()
        app.buttons["设置"].firstMatch.tap()
        let about = app.buttons["关于 Motion"]
        XCTAssertTrue(about.waitForExistence(timeout: 10))
        about.tap()
        XCTAssertTrue(app.staticTexts["关于作者"].waitForExistence(timeout: 10))
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "iPhone 关于 Motion"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        let license = app.buttons["查看完整开源许可"].firstMatch
        if license.exists { license.tap() }
        app.buttons["云同步"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["服务商"].waitForExistence(timeout: 10))
        // 未登录 Apple 账户的模拟器也必须显示 iCloud 配置，而不是报 IPC 缺失。
        XCTAssertFalse(app.staticTexts["无法读取云同步配置"].exists)
    }
}
