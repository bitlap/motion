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

    func testMarkdownUsesSystemShareSheet() {
        let app = launchApp()
        let actions = app.buttons["页面操作"].firstMatch
        XCTAssertTrue(actions.waitForExistence(timeout: 20))
        actions.tap()
        app.buttons["导出 Markdown"].firstMatch.tap()
        let sheet = app.otherElements["ActivityListView"].firstMatch
        XCTAssertTrue(sheet.waitForExistence(timeout: 15), "Markdown 应通过系统分享面板导出")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "iPhone 系统分享"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        // 取消不写入外部位置，也不把取消当作导出成功。
        sheet.swipeDown()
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
