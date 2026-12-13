import XCTest

final class MotionUITests: XCTestCase {
    private func launchApp() -> XCUIApplication {
        // 每个用例独立恢复方向，避免前一个旋转用例失败后影响后续检查。
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication(bundleIdentifier: "org.bitlap.motion")
        // 复现 Xcode 的日志镜像环境，验证入口不会陷入日志递归死锁。
        app.launchEnvironment["OS_ACTIVITY_DT_MODE"] = "YES"
        app.launchArguments = ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 30))
        let portrait = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in app.frame.width < app.frame.height }, object: app)
        XCTAssertEqual(XCTWaiter.wait(for: [portrait], timeout: 10), .completed)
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

    func testAdaptiveDialogsStayWithinKeyboardViewportAfterRotation() {
        XCUIDevice.shared.orientation = .portrait
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = launchApp()
        defer { app.terminate() }
        func button(_ chinese: String, _ english: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format: "label IN %@", [chinese, english])).firstMatch
        }
        let actions = button("页面操作", "Page actions")
        XCTAssertTrue(actions.waitForExistence(timeout: 20))
        let manage = button("切换或管理空间", "Switch or manage workspaces")
        if !manage.isHittable { button("展开侧栏", "Expand sidebar").tap() }
        XCTAssertTrue(manage.waitForExistence(timeout: 10))
        manage.tap()
        button("新建项目空间", "New workspace").tap()
        let name = app.textFields.matching(NSPredicate(format: "label IN %@", ["空间名称", "Workspace name"])).firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: 10))
        name.tap()
        // 无空格的长名称不能把面板或相邻图标按钮撑出屏幕。
        name.typeText(String(repeating: "LongWorkspace", count: 5))
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
        func dismissKeyboardTutorial() {
            // 新模拟器首次弹出键盘时可能出现系统 QuickPath 教学层。
            let proceed = app.buttons.matching(NSPredicate(format: "label IN %@", ["Continue", "继续"])).firstMatch
            if proceed.exists && proceed.isHittable { proceed.tap() }
        }
        dismissKeyboardTutorial()
        func checkVisible(_ element: XCUIElement, _ message: String) -> Bool {
            let ready = NSPredicate { _, _ in
                let bounds = element.frame
                let statusBar = app.statusBars.firstMatch
                let top = statusBar.exists ? statusBar.frame.maxY : app.frame.minY
                let accessory = app.toolbars.matching(identifier: "Toolbar").firstMatch
                let keyboardTop = accessory.exists ? min(accessory.frame.minY, keyboard.frame.minY) : keyboard.frame.minY
                return element.isHittable && bounds.minX >= 0 && bounds.maxX <= app.frame.maxX + 1 &&
                    bounds.minY >= top && bounds.maxY <= keyboardTop + 1
            }
            let result = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: ready, object: app)], timeout: 10)
            XCTAssertEqual(result, .completed, "\(message)：控件 \(element.frame)，键盘 \(keyboard.frame)，窗口 \(app.frame)")
            if result != .completed {
                print(app.debugDescription)
                let screenshot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
                screenshot.name = message
                screenshot.lifetime = .keepAlways
                add(screenshot)
            }
            return result == .completed
        }
        guard checkVisible(name, "工作空间名称应位于键盘上方"),
              checkVisible(button("创建空间", "Create workspace"), "底部按钮应位于键盘上方") else { return }
        button("更改空间图标", "Change workspace icon").tap()
        let search = app.searchFields.matching(NSPredicate(format: "label IN %@", ["搜索图标", "Search icons"])).firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        search.tap()
        search.typeText("home")
        XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
        guard checkVisible(search, "嵌套图标面板的输入框应完整可见") else { return }
        XCUIDevice.shared.orientation = .landscapeLeft
        expectation(for: NSPredicate { _, _ in app.frame.width > app.frame.height }, evaluatedWith: app)
        waitForExpectations(timeout: 10)
        dismissKeyboardTutorial()
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        search.tap()
        search.typeText("x")
        XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
        guard checkVisible(search, "旋转后输入框不能越过屏幕或键盘") else { return }
        let screenshot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        screenshot.name = "横屏嵌套图标弹窗与键盘"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        let close = app.buttons.matching(NSPredicate(format: "label IN %@", ["关闭", "Close"]))
            .allElementsBoundByIndex.first(where: { $0.isHittable })
        XCTAssertNotNil(close)
        close?.tap()
        XCTAssertTrue(search.waitForNonExistence(timeout: 10))
        XCUIDevice.shared.orientation = .portrait
        expectation(for: NSPredicate { _, _ in app.frame.width < app.frame.height }, evaluatedWith: app)
        waitForExpectations(timeout: 10)
        XCTAssertTrue(name.waitForExistence(timeout: 10))
        name.tap()
        XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
        guard checkVisible(name, "关闭嵌套面板后应恢复父面板") else { return }
        button("取消", "Cancel").tap()
        XCTAssertTrue(name.waitForNonExistence(timeout: 10))
        XCTAssertTrue(actions.waitForExistence(timeout: 10))
        XCTAssertTrue(actions.isHittable)
        XCTAssertGreaterThanOrEqual(actions.frame.minX, 0)
        XCTAssertLessThanOrEqual(actions.frame.maxX, app.frame.maxX)
        app.terminate()
    }

    func testTabletSubmenuTracksKeyboardViewport() throws {
        XCUIDevice.shared.orientation = .portrait
        defer { XCUIDevice.shared.orientation = .portrait }
        let app = launchApp()
        defer { app.terminate() }
        guard app.frame.width >= 700 else { throw XCTSkip("宽屏浮动菜单在 iPad 验证，手机使用底部面板") }
        XCUIDevice.shared.orientation = .landscapeLeft
        expectation(for: NSPredicate { _, _ in app.frame.width > app.frame.height }, evaluatedWith: app)
        waitForExpectations(timeout: 10)
        let actions = app.buttons.matching(NSPredicate(format: "label IN %@", ["页面操作", "Page actions"])).firstMatch
        XCTAssertTrue(actions.waitForExistence(timeout: 20))
        actions.tap()
        let filter = app.textFields.matching(NSPredicate(format: "label IN %@", ["筛选页面操作", "Filter page actions"])).firstMatch
        XCTAssertTrue(filter.waitForExistence(timeout: 10))
        filter.tap()
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
        let appearance = app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", ["外观与布局", "Appearance and layout"])).firstMatch
        XCTAssertTrue(appearance.waitForExistence(timeout: 10))
        appearance.tap()
        let cover = app.buttons.matching(NSPredicate(format: "label IN %@", ["添加封面", "移除封面", "Add cover", "Remove cover"])).firstMatch
        XCTAssertTrue(cover.waitForExistence(timeout: 10))
        let ready = NSPredicate { _, _ in
            // 点击二级菜单会将焦点交给按钮，WebKit 可能同时收起键盘。
            // 检查当前可用区域，不能继续读取已经消失的 Keyboard 元素。
            let bottom = keyboard.exists ? keyboard.frame.minY : app.frame.maxY
            return cover.isHittable && cover.frame.minY >= app.frame.minY && cover.frame.maxY <= bottom + 1 &&
                cover.frame.minX >= 0 && cover.frame.maxX <= app.frame.maxX + 1
        }
        expectation(for: ready, evaluatedWith: app)
        waitForExpectations(timeout: 10)
        let screenshot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        screenshot.name = "iPad 横屏二级菜单键盘切换后"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    func testSearchStaysWithinKeyboardViewport() {
        let app = launchApp()
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        let tablet = app.frame.width >= 700
        if tablet {
            XCUIDevice.shared.orientation = .landscapeLeft
            expectation(for: NSPredicate { _, _ in app.frame.width > app.frame.height }, evaluatedWith: app)
            waitForExpectations(timeout: 10)
        }
        let open = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ OR label BEGINSWITH %@", "搜索页面", "Search pages")).firstMatch
        if !open.isHittable {
            app.buttons.matching(NSPredicate(format: "label IN %@", ["展开侧栏", "Expand sidebar"])).firstMatch.tap()
        }
        XCTAssertTrue(open.waitForExistence(timeout: 10))
        open.tap()
        let search = app.searchFields.matching(NSPredicate(format: "label IN %@", ["搜索资料库", "Search library"])).firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        search.tap()
        search.typeText("Motion")
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
        let close = app.buttons.matching(NSPredicate(format: "label IN %@", ["关闭", "Close"])).firstMatch
        let ready = NSPredicate { _, _ in
            let accessory = app.toolbars.matching(identifier: "Toolbar").firstMatch
            let bottom = accessory.exists ? min(accessory.frame.minY, keyboard.frame.minY) : keyboard.frame.minY
            return search.isHittable && close.isHittable && search.frame.maxY <= bottom + 1 &&
                search.frame.minX >= 0 && search.frame.maxX <= app.frame.maxX + 1 && close.frame.maxX <= app.frame.maxX + 1
        }
        expectation(for: ready, evaluatedWith: app)
        waitForExpectations(timeout: 10)
        let screenshot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        screenshot.name = tablet ? "iPad 横屏整页搜索与键盘" : "iPhone 竖屏搜索与键盘"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        close.tap()
        XCTAssertTrue(search.waitForNonExistence(timeout: 10))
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
