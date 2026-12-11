use objc2_app_kit::{NSView, NSWindow, NSWindowButton, NSWindowStyleMask};
use objc2_foundation::NSPoint;
use tauri::{async_runtime::channel, webview::PlatformWebview, WebviewWindow};

fn close_button_center(webview: PlatformWebview) -> Option<f64> {
    // Tauri lends valid AppKit objects on the main thread for this callback.
    let (window, view) = unsafe {
        (
            webview.ns_window().cast::<NSWindow>().as_ref()?,
            webview.inner().cast::<NSView>().as_ref()?,
        )
    };
    if window.styleMask().contains(NSWindowStyleMask::FullScreen) {
        return None;
    }
    let button = window.standardWindowButton(NSWindowButton::CloseButton)?;
    if button.isHiddenOrHasHiddenAncestor() {
        return None;
    }
    let bounds = button.bounds();
    let center = NSPoint::new(
        bounds.origin.x + bounds.size.width / 2.0,
        bounds.origin.y + bounds.size.height / 2.0,
    );
    let point = view.convertPoint_fromView(center, Some(&button));
    let viewport = view.bounds();
    let y = point.y - viewport.origin.y;
    Some(if view.isFlipped() {
        y
    } else {
        viewport.size.height - y
    })
}

#[tauri::command]
pub async fn macos_close_button_center(window: WebviewWindow) -> Option<f64> {
    let (sender, mut receiver) = channel(1);
    window
        .with_webview(move |webview| {
            let _ = sender.try_send(close_button_center(webview));
        })
        .ok()?;
    receiver.recv().await.flatten()
}
