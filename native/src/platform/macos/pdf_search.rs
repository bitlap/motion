//! PDFKit 只解析已通过校验的本地数据，不触发网络取件或 OCR。
use objc2::{
    class, msg_send,
    rc::{autoreleasepool, Retained},
    runtime::AnyObject,
};
use objc2_foundation::{NSData, NSString};

#[link(name = "PDFKit", kind = "framework")]
extern "C" {}

pub(crate) fn text(bytes: Vec<u8>) -> Option<String> {
    autoreleasepool(|_| unsafe {
        let data = NSData::from_vec(bytes);
        let doc: objc2::rc::Allocated<AnyObject> = msg_send![class!(PDFDocument), alloc];
        let doc: Option<Retained<AnyObject>> = msg_send![doc, initWithData: &*data];
        let doc = doc?;
        let count: usize = msg_send![&*doc, pageCount];
        let mut out = String::new();
        for i in 0..count.min(200) {
            let page: Option<Retained<AnyObject>> = msg_send![&*doc, pageAtIndex: i];
            if let Some(page) = page {
                let text: Option<Retained<NSString>> = msg_send![&*page, string];
                if let Some(text) = text {
                    out.push_str(&text.to_string());
                    out.push('\n');
                    if out.len() >= 1024 * 1024 {
                        break;
                    }
                }
            }
        }
        Some(out)
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn reads_embedded_text() {
        // 在内存构造最小单页，避免使用本机用户文档。
        let stream = "BT /F1 12 Tf 10 10 Td (Motion test) Tj ET";
        let objects = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>".to_string(),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(),
            format!("<< /Length {} >>\nstream\n{stream}\nendstream",stream.len())
        ];
        let mut data = String::from("%PDF-1.4\n");
        let mut offsets = String::from("xref\n0 6\n0000000000 65535 f \n");
        for (i, obj) in objects.iter().enumerate() {
            offsets.push_str(&format!("{:010} 00000 n \n", data.len()));
            data.push_str(&format!("{} 0 obj\n{obj}\nendobj\n", i + 1));
        }
        data.push_str(&format!(
            "{offsets}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n",
            data.len()
        ));
        assert!(super::text(data.into_bytes())
            .unwrap()
            .contains("Motion test"));
    }
}
