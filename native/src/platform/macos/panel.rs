//! 共用的非激活浮层，快捷键和菜单栏按鼠标所在屏幕布局。
use super::{calendar, clipboard};
use objc2::{
    define_class, msg_send, rc::Retained, runtime::AnyObject, sel, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{
    NSBackingStoreType, NSColor, NSEvent, NSPanel, NSScreen, NSStatusWindowLevel, NSView, NSWindow,
    NSWindowCollectionBehavior as Behavior, NSWindowStyleMask,
};
use objc2_foundation::{NSObjectNSDelayedPerforming, NSPoint, NSRect};
use std::cell::{Cell, RefCell};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
const CORNER_RADIUS: f64 = 13.0;
// Tauri 普通窗口即使 isVisible 为真，也可能仍在其他应用全屏桌面之后。
// 由不激活主应用的 NSPanel 展示内容，隐藏的宿主只负责 WebView 和 IPC 生命周期。
define_class!(
    #[unsafe(super(NSPanel))]
    #[thread_kind = MainThreadOnly]
    #[name = "MotionFloatingPanel"]
    struct MotionPanel;

    impl MotionPanel {
        #[unsafe(method(canBecomeKeyWindow))]
        fn accepts_key(&self) -> bool {
            true
        }

        #[unsafe(method(resignKeyWindow))]
        fn resign_key(&self) {
            // 等 AppKit 完成焦点交接再拆除视图。延迟回调只关闭原面板。
            unsafe {
                let _: () = msg_send![super(self), resignKeyWindow];
                self.performSelector_withObject_afterDelay(sel!(dismissIfInactive:), None, 0.0);
            }
        }

        #[unsafe(method(dismissIfUnloaded:))]
        fn dismiss_if_unloaded(&self, _sender: Option<&AnyObject>) {
            // 脚本异常时释放不可见的键盘焦点，不把空白 WebView 暴露出来。
            let unloaded = ACTIVE.with_borrow(|item| {
                item.as_ref().is_some_and(|p| std::ptr::eq(&*p.window, self) && self.alphaValue() == 0.)
            });
            if unloaded {
                dismiss();
            }
        }

        #[unsafe(method(dismissIfInactive:))]
        fn dismiss_if_inactive(&self, _sender: Option<&AnyObject>) {
            let is_current = ACTIVE.with_borrow(|item| {
                item.as_ref().is_some_and(|p| std::ptr::eq(&*p.window, self) && !p.pinned.get())
            });
            if is_current && !self.isKeyWindow() {
                dismiss();
            }
        }
    }
);

struct Presentation {
    window: Retained<MotionPanel>,
    host: WebviewWindow,
    native_host: Retained<NSWindow>,
    pinned: Cell<bool>,
    hovering: Cell<bool>,
}

thread_local! {
    static ACTIVE: RefCell<Option<Presentation>> = const { RefCell::new(None) };
}

fn dismiss() {
    let Some(panel) = ACTIVE.take() else {
        return;
    };
    if panel.host.label() == calendar::ID {
        let _ = tauri::Emitter::emit_to(&panel.host, "main", "calendar-closed", ());
    }
    panel.window.orderOut(None);
    // 月历复用宿主，剪贴板关闭时释放预览和历史数据。
    let content = panel.window.contentView();
    panel.window.setContentView(None);
    panel.native_host.setContentView(content.as_deref());
    if panel.host.label() != calendar::ID {
        if let Err(error) = panel.host.destroy() {
            eprintln!("Could not close panel: {error}");
        }
    }
}

pub(super) fn contains(frame: NSRect, point: NSPoint) -> bool {
    (frame.origin.x..frame.origin.x + frame.size.width).contains(&point.x)
        // AppKit 纵轴朝上，鼠标贴在菜单栏最上边时也属于这个屏幕。
        && point.y > frame.origin.y
        && point.y <= frame.origin.y + frame.size.height
}

pub(super) fn prepare(
    app: &AppHandle,
    id: &str,
    title: &str,
    width: f64,
    height: f64,
) -> tauri::Result<WebviewWindow> {
    if let Some(host) = app.get_webview_window(id) {
        return Ok(host);
    }
    WebviewWindowBuilder::new(app, id, WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(width, height)
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .visible(false)
        .focused(false)
        .build()
}

pub(super) fn toggle(
    app: &AppHandle,
    id: &'static str,
    title: &str,
    frame_for: impl FnOnce(&NSScreen) -> NSRect,
) -> tauri::Result<()> {
    display_panel(app, id, title, false, false, frame_for)
}

pub(super) fn display_panel(
    app: &AppHandle,
    id: &'static str,
    title: &str,
    hover: bool,
    pinned: bool,
    frame_for: impl FnOnce(&NSScreen) -> NSRect,
) -> tauri::Result<()> {
    if hover && ACTIVE.with_borrow(|item| item.is_some()) {
        return Ok(());
    }
    let mtm = MainThreadMarker::new().expect("浮层必须在主线程处理");
    // 自动隐藏的菜单栏在滑入时可能越过屏幕边缘。用鼠标所在的屏幕取缩放和可用区域。
    let mouse = NSEvent::mouseLocation();
    let Some(screen) = NSScreen::screens(mtm)
        .iter()
        .find(|s| contains(s.frame(), mouse))
    else {
        return Ok(());
    };
    let frame = frame_for(&screen);
    if ACTIVE.with_borrow(|a| a.as_ref().is_some_and(|p| p.host.label() != id)) {
        dismiss();
    }
    if let Some(window) = ACTIVE.with_borrow(|a| a.as_ref().map(|p| p.window.clone())) {
        if window.isOnActiveSpace()
            && window.isVisible()
            && contains(screen.frame(), window.frame().origin)
        {
            dismiss();
            return Ok(());
        }
        window.setFrame_display(frame, true);
        window.makeKeyAndOrderFront(None);
        return Ok(());
    }
    let host = prepare(app, id, title, frame.size.width, frame.size.height)?;
    let owner = host.clone();
    let result = host.with_webview(move |webview| {
        // Tauri 在主线程提供有效的 NSWindow 和 WKWebView。只在回调期间借用视图，
        // 面板持有宿主窗口，关闭时再交还内容。
        let native_host = unsafe { Retained::retain(webview.ns_window().cast::<NSWindow>()) };
        let view = unsafe { webview.inner().cast::<NSView>().as_ref() };
        if let (Some(native_host), Some(view)) = (native_host, view) {
            if let Some(content) = native_host.contentView() {
                let window = create_panel(MainThreadMarker::from(view), frame);
                window.setTitle(&native_host.title());
                native_host.setContentView(None);
                window.setContentView(Some(&content));
                content.setWantsLayer(true);
                if let Some(layer) = content.layer() {
                    window.setOpaque(false);
                    window.setBackgroundColor(Some(&NSColor::clearColor()));
                    layer.setCornerRadius(CORNER_RADIUS);
                    layer.setMasksToBounds(true);
                    window.invalidateShadow();
                }
                window.setAlphaValue(0.);
                if id == clipboard::ID {
                    unsafe {
                        window.performSelector_withObject_afterDelay(
                            sel!(dismissIfUnloaded:),
                            None,
                            5.,
                        );
                    }
                }
                ACTIVE.set(Some(Presentation {
                    window: window.clone(),
                    native_host,
                    // 通知中心交还焦点时会短暂触发失焦。通知打开的月历从第一帧起固定。
                    pinned: Cell::new(pinned),
                    hovering: Cell::new(hover),
                    host: owner,
                }));
                // 悬停预览时不抢走其他应用的键盘焦点。
                if hover {
                    window.orderFrontRegardless();
                } else {
                    window.makeKeyAndOrderFront(None);
                    window.makeFirstResponder(Some(view));
                }
                if id == calendar::ID {
                    refresh_calendar();
                }
                return;
            }
        }
        eprintln!("Panel WebView is unavailable");
        let _ = owner.destroy();
    });
    if result.is_err() {
        let _ = host.destroy();
    }
    result
}

fn create_panel(mtm: MainThreadMarker, frame: NSRect) -> Retained<MotionPanel> {
    // 无边框面板只接收自身的键盘事件，不激活或切换主窗口所在的桌面。
    let window: Retained<MotionPanel> = unsafe {
        msg_send![
            MotionPanel::alloc(mtm),
            initWithContentRect: frame,
            styleMask: NSWindowStyleMask::NonactivatingPanel,
            backing: NSBackingStoreType::Buffered,
            defer: false
        ]
    };
    // 所有权由 Retained 管理，关闭时 AppKit 不再额外释放。
    unsafe { window.setReleasedWhenClosed(false) };
    window.setCollectionBehavior(
        Behavior::CanJoinAllSpaces
            | Behavior::FullScreenAuxiliary
            | Behavior::Transient
            | Behavior::IgnoresCycle
            | Behavior::CanJoinAllApplications,
    );
    window.setLevel(NSStatusWindowLevel);
    window.setHidesOnDeactivate(false);
    window
}

pub(super) fn close(id: &str) {
    if ACTIVE.with_borrow(|a| a.as_ref().is_some_and(|p| p.host.label() == id)) {
        dismiss();
    }
}

pub(super) fn refresh_calendar() {
    ACTIVE.with_borrow(|active| {
        if let Some(panel) = active.as_ref().filter(|p| p.host.label() == calendar::ID) {
            calendar::refresh(&panel.host, panel.window.windowNumber());
        }
    })
}

pub(super) fn reveal_clipboard(view: &NSView) {
    ACTIVE.with_borrow(|active| {
        if let Some(panel) = active.as_ref().filter(|p| p.host.label() == clipboard::ID) {
            if view
                .window()
                .is_some_and(|w| std::ptr::eq(&*w, &*panel.window as &NSWindow))
            {
                panel.window.setAlphaValue(1.);
            }
        }
    })
}

pub(super) fn reveal_calendar(number: isize) -> bool {
    ACTIVE.with_borrow(|active| {
        if let Some(panel) = active.as_ref().filter(|p| p.host.label() == calendar::ID) {
            // 快速关闭再打开时，旧窗口的首帧回调不能把新窗口提前显示出来。
            if panel.window.windowNumber() == number {
                panel.window.setAlphaValue(1.);
                return true;
            }
        }
        false
    })
}

// 保持顶边和锚点不动，仅在有待办时向下延伸。过期回调不影响新窗口。
pub(super) fn layout(number: isize, height: f64, pinned: Option<bool>) {
    ACTIVE.with_borrow(|a| {
        let Some(p) = a
            .as_ref()
            .filter(|p| p.host.label() == calendar::ID && p.window.windowNumber() == number)
        else {
            return;
        };
        if let Some(pin) = pinned {
            p.pinned.set(pin);
            p.hovering.set(false);
            if pin {
                p.window.makeKeyAndOrderFront(None);
            }
        }
        let mut frame = p.window.frame();
        let top = frame.origin.y + frame.size.height;
        let bottom = p
            .window
            .screen()
            .map(|s| s.visibleFrame().origin.y)
            .unwrap_or(frame.origin.y - 300.);
        frame.size.height = height.min(top - bottom).max(180.);
        frame.origin.y = top - frame.size.height;
        if p.window.frame() != frame {
            p.window.setFrame_display(frame, true);
        }
    });
}

pub(super) fn hovering() -> bool {
    ACTIVE.with_borrow(|a| a.as_ref().is_some_and(|p| p.hovering.get()))
}

pub(super) fn mouse_in_calendar() -> bool {
    ACTIVE.with_borrow(|a| {
        a.as_ref().is_some_and(|p| {
            p.host.label() == calendar::ID && contains(p.window.frame(), NSEvent::mouseLocation())
        })
    })
}

pub(super) fn pin_hover() -> bool {
    ACTIVE.with_borrow(|a| {
        let Some(p) = a.as_ref().filter(|p| p.hovering.replace(false)) else {
            return false;
        };
        p.pinned.set(true);
        p.window.makeKeyAndOrderFront(None);
        let _ = tauri::Emitter::emit_to(
            &p.host,
            calendar::ID,
            "calendar-pinned",
            p.window.windowNumber(),
        );
        true
    })
}
