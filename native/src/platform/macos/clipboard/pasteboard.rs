use super::store::{Body, Entry};
use image::{ImageFormat, ImageReader};
use objc2::rc::Retained;
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSPasteboard, NSRunningApplication, NSWorkspace,
};
use objc2_foundation::{NSData, NSDataBase64EncodingOptions, NSDictionary, NSString};
use std::ffi::{c_char, c_void, CStr, CString};
use std::{collections::HashSet, io::Cursor};
use tauri::{Manager, WebviewWindow};

const TEXT: &str = "public.utf8-plain-text";
const FILE: &str = "public.file-url";
const PNG: &str = "public.png";
const SELF: &str = "org.bitlap.motion.clipboard-replay";

extern "C" {
    fn motion_clip_files(board: *const NSPasteboard) -> *mut c_char;
    fn motion_clip_free(text: *mut c_char);
    fn motion_clip_write_files(board: *const NSPasteboard, text: *const c_char) -> bool;
    fn motion_clip_drag(
        view: *mut c_void,
        text: *const c_char,
        bytes: *const u8,
        length: usize,
    ) -> bool;
}

fn files(board: &NSPasteboard) -> Option<String> {
    unsafe {
        let ptr = motion_clip_files(board);
        if ptr.is_null() {
            return None;
        }
        let urls = CStr::from_ptr(ptr).to_str().ok().map(str::to_owned);
        motion_clip_free(ptr);
        urls
    }
}

#[tauri::command]
pub async fn clipboard_drag(window: WebviewWindow, id: i64) -> Result<(), String> {
    super::allow(&window)?;
    let app = window.app_handle().clone();
    let body = tauri::async_runtime::spawn_blocking(move || {
        super::database(&app, |db| super::store::read(db, id))
    })
    .await
    .map_err(|_| "drag")??;
    match body.kind.as_str() {
        "image" if !body.image.is_empty() => (),
        "file" if body.image.is_empty() => (),
        _ => return Err("drag".into()),
    }
    let text = CString::new(body.text).map_err(|_| "file")?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |view| {
            let ok = unsafe {
                motion_clip_drag(
                    view.inner().cast(),
                    text.as_ptr(),
                    body.image.as_ptr(),
                    body.image.len(),
                )
            };
            let _ = tx.send(ok);
        })
        .map_err(|_| "window")?;
    rx.await
        .unwrap_or(false)
        .then_some(())
        .ok_or_else(|| "drag".into())
}

pub(super) fn classify(value: &str) -> (&'static str, &'static str) {
    let trimmed = value.trim();
    if trimmed.starts_with('#')
        && matches!(trimmed.len(), 4 | 5 | 7 | 9)
        && trimmed[1..].bytes().all(|c| c.is_ascii_hexdigit())
    {
        return ("color", "HEX");
    }
    if (trimmed.starts_with("https://") || trimmed.starts_with("http://"))
        && !trimmed.contains(char::is_whitespace)
    {
        return ("link", "URL");
    }
    let first = trimmed.split_whitespace().next().unwrap_or("");
    if first.len() <= 8
        && matches!(
            first.to_ascii_uppercase().as_str(),
            "SELECT"
                | "INSERT"
                | "UPDATE"
                | "DELETE"
                | "CREATE"
                | "WITH"
                | "ALTER"
                | "DROP"
                | "EXPLAIN"
        )
        && (trimmed.contains('\n')
            || trimmed.contains(';')
            || trimmed.to_ascii_uppercase().contains(" FROM "))
    {
        return ("code", "SQL");
    }
    if trimmed.starts_with(['{', '[']) && serde_json::from_str::<serde_json::Value>(trimmed).is_ok()
    {
        return ("code", "JSON");
    }
    if matches!(
        first,
        "git" | "npm" | "cargo" | "curl" | "#!/bin/bash" | "#!/bin/zsh"
    ) {
        return ("code", "Shell");
    }
    if matches!(
        first,
        "fn" | "const"
            | "function"
            | "def"
            | "import"
            | "async"
            | "class"
            | "pub"
            | "package"
            | "export"
    ) && trimmed.contains(['\n', ';', '{', '('])
    {
        return ("code", "Code");
    }
    ("text", "Text")
}

fn png(data: &NSData) -> Option<Vec<u8>> {
    let rep = NSBitmapImageRep::imageRepWithData(data)?;
    if !(1..=32_000_000).contains(&rep.pixelsWide().saturating_mul(rep.pixelsHigh())) {
        return None;
    }
    // 不传入自定义编码属性，输出统一为 PNG。
    let bytes = unsafe {
        rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
    }?;
    (bytes.len() <= 24 * 1024 * 1024).then(|| bytes.to_vec())
}

pub(super) fn thumbnail(bytes: &[u8], width: u32) -> Option<String> {
    let mut reader = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(128 * 1024 * 1024);
    limits.max_image_width = Some(16384);
    limits.max_image_height = Some(16384);
    reader.limits(limits);
    let image = reader.decode().ok()?.thumbnail(width, width);
    let mut out = Cursor::new(Vec::new());
    image.write_to(&mut out, ImageFormat::Png).ok()?;
    Some(
        NSData::from_vec(out.into_inner())
            .base64EncodedStringWithOptions(NSDataBase64EncodingOptions::empty())
            .to_string(),
    )
}

pub(super) struct Capture {
    entry: Entry,
    icon_bundle: Option<String>,
}

pub(super) fn capture(
    board: &NSPasteboard,
    known: &mut HashSet<String>,
    version: isize,
) -> Option<Capture> {
    capture_with_source(board, known, version, || {
        NSWorkspace::sharedWorkspace().frontmostApplication()
    })
}

fn capture_with_source(
    board: &NSPasteboard,
    known: &mut HashSet<String>,
    version: isize,
    source_app: impl FnOnce() -> Option<Retained<NSRunningApplication>>,
) -> Option<Capture> {
    let types = board.types()?;
    let has = |name: &str| types.containsObject(&NSString::from_str(name));
    // 在读取内容前检查敏感、临时和自行写入的标记。
    if [
        SELF,
        "org.nspasteboard.ConcealedType",
        "org.nspasteboard.TransientType",
        "org.nspasteboard.AutoGeneratedType",
        "com.agilebits.onepassword",
        "de.petermaurer.TransientPasteboardType",
    ]
    .iter()
    .any(|t| has(t))
    {
        return None;
    }
    let app = source_app();
    let source = app
        .as_ref()
        .and_then(|a| a.localizedName())
        .map(|s| s.to_string())
        .unwrap_or_else(|| "macOS".into());
    let mut entry = Entry {
        kind: "text",
        format: String::new(),
        source,
        text: String::new(),
        image: Vec::new(),
        thumb: None,
        icon: None,
        rich: None,
    };
    if has(FILE) {
        // 只记录 Finder 提供的文件引用，绝不读取引用指向的文件。
        entry.kind = "file";
        entry.text = files(board)?;
        let count = entry.text.lines().count();
        entry.format = if count > 1 {
            format!("URL × {count}")
        } else {
            "URL".into()
        };
    } else if let Some(t) = [PNG, "public.tiff", "public.jpeg"]
        .into_iter()
        .find(|t| has(t))
    {
        let bytes = board.dataForType(&NSString::from_str(t))?;
        if bytes.len() > 96 * 1024 * 1024 {
            return None;
        }
        entry.image = bytes.to_vec();
        entry.kind = "image";
        entry.format = t.into();
    } else if has(TEXT) {
        let text = board.stringForType(&NSString::from_str(TEXT))?;
        if text.len() > 2 * 1024 * 1024 {
            return None;
        }
        entry.text = text.to_string();
        if entry.text.trim().is_empty() || entry.text.len() > 2 * 1024 * 1024 {
            return None;
        }
        entry.rich = ["public.rtf", "public.html"]
            .into_iter()
            .filter(|t| has(t))
            .find_map(|t| {
                let data = board.dataForType(&NSString::from_str(t))?;
                (data.len() <= 2 * 1024 * 1024).then(|| (t.into(), data.to_vec()))
            });
    } else {
        return None;
    }
    // 校验发生在读取完原始内容后，避免首次生成来源图标时错过新内容。
    if board.changeCount() != version {
        return None;
    }
    let icon_bundle = if known.insert(entry.source.clone()) {
        app.and_then(|a| a.bundleIdentifier())
            .map(|id| id.to_string())
    } else {
        None
    };
    Some(Capture { entry, icon_bundle })
}

// 解码、缩略图和大段文本分类都在写入线程执行，不阻塞下一次采集。
pub(super) fn prepare(raw: Capture) -> Option<Entry> {
    let mut entry = raw.entry;
    entry.icon = raw
        .icon_bundle
        .and_then(|id| {
            NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str(&id))
                .firstObject()
        })
        .and_then(|app| app.icon())
        .and_then(|icon| icon.TIFFRepresentation())
        .and_then(|data| png(&data))
        .and_then(|bytes| thumbnail(&bytes, 64));
    if entry.kind == "image" {
        if entry.format != PNG || entry.image.len() > 24 * 1024 * 1024 {
            entry.image = png(&NSData::from_vec(entry.image))?;
        }
        entry.thumb = Some(thumbnail(&entry.image, 220)?);
        entry.format = "PNG".into();
    } else if entry.kind == "text" {
        let (kind, format) = classify(&entry.text);
        entry.kind = kind;
        entry.format = format.into();
    }
    Some(entry)
}

pub fn replay(board: &NSPasteboard, body: &Body) -> bool {
    if body.kind == "file" {
        return CString::new(body.text.as_str())
            .is_ok_and(|text| unsafe { motion_clip_write_files(board, text.as_ptr()) });
    }
    board.clearContents();
    board.setString_forType(&NSString::from_str("1"), &NSString::from_str(SELF));
    if let Some((flavor, data)) = &body.rich {
        board.setData_forType(Some(&NSData::with_bytes(data)), &NSString::from_str(flavor));
    }
    match body.kind.as_str() {
        "image" => board.setData_forType(
            Some(&NSData::with_bytes(&body.image)),
            &NSString::from_str(PNG),
        ),
        _ => board.setString_forType(&NSString::from_str(&body.text), &NSString::from_str(TEXT)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn isolated_pasteboard_round_trip() {
        objc2::rc::autoreleasepool(|_| {
            // 测试只使用独立命名的粘贴板，不碰用户正在使用的通用粘贴板。
            let board = NSPasteboard::pasteboardWithUniqueName();
            // 独立粘贴板没有前台来源。避免测试线程在无应用主循环时请求桌面应用图标。
            let mut known = HashSet::new();
            let mut read = || {
                capture_with_source(&board, &mut known, board.changeCount(), || None)
                    .and_then(prepare)
            };
            board.clearContents();
            assert!(board
                .setString_forType(&NSString::from_str("SELECT 1;"), &NSString::from_str(TEXT)));
            let flavor = NSString::from_str("public.html");
            let html = NSData::with_bytes(b"<b>SELECT 1;</b>");
            board.setData_forType(Some(&html), &flavor);
            let sql = read().unwrap();
            assert_eq!(sql.format, "SQL");
            assert_eq!(sql.rich.as_ref().unwrap().1, html.to_vec());
            assert!(replay(
                &board,
                &Body {
                    kind: "code".into(),
                    text: sql.text,
                    rich: sql.rich,
                    ..Body::default()
                }
            ));
            assert_eq!(board.dataForType(&flavor).unwrap().to_vec(), html.to_vec());
            board.clearContents();
            board.setString_forType(&NSString::from_str("private"), &NSString::from_str(TEXT));
            board.setString_forType(
                &NSString::from_str("1"),
                &NSString::from_str("org.nspasteboard.ConcealedType"),
            );
            assert!(read().is_none());
            board.clearContents();
            let urls = "file:///tmp/a%20b.txt\nfile:///tmp/%E6%B5%8B%0A.png";
            let mut group = Body {
                kind: "file".into(),
                text: urls.into(),
                ..Body::default()
            };
            assert!(replay(&board, &group));
            assert_eq!(files(&board).as_deref(), Some(urls));
            assert!(read().is_none());
            group.text.push_str("\nhttps://example.com");
            assert!(!replay(&board, &group));
            assert_eq!(files(&board).as_deref(), Some(urls));
            board.clearContents();
            let image = include_bytes!("../../../../icons/128x128.png");
            board.setData_forType(Some(&NSData::with_bytes(image)), &NSString::from_str(PNG));
            let item = read().unwrap();
            assert!(item.thumb.is_some());
            assert!(replay(
                &board,
                &Body {
                    kind: "image".into(),
                    text: String::new(),
                    rich: None,
                    image: item.image
                }
            ));
            assert_eq!(
                board
                    .dataForType(&NSString::from_str(PNG))
                    .unwrap()
                    .to_vec(),
                image
            );
            assert!(read().is_none());
            board.clearContents();
        })
    }
    #[test]
    fn clipboard_kinds() {
        for (s, k) in [
            ("#8275F6", "color"),
            ("https://example.org", "link"),
            ("select * from t", "code"),
            ("{\"a\":1}", "code"),
            ("普通段落", "text"),
        ] {
            assert_eq!(classify(s).0, k);
        }
    }
}
