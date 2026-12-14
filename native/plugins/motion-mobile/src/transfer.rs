//! Android WebView 只能通过 JSON 发送 IPC 请求。串行接收一份附件，避免将整份文件展开成 JSON 数字数组。
use base64::{engine::general_purpose::STANDARD, Engine};
use std::sync::Mutex;

const MAX_BYTES: usize = 256 * 1024 * 1024;
const CHUNK: usize = 192 * 1024;
static PENDING: Mutex<Option<(String, Vec<u8>)>> = Mutex::new(None);

pub fn append(id: String, offset: usize, data: &str) -> Result<(), &'static str> {
    if id.is_empty() || id.len() > 64 || data.len() > CHUNK / 3 * 4 {
        return Err("附件分块无效");
    }
    let bytes = STANDARD.decode(data).map_err(|_| "附件编码无效")?;
    let mut pending = PENDING.lock().map_err(|_| "附件缓存不可用")?;
    if offset == 0 {
        *pending = Some((id.clone(), Vec::new()));
    }
    let (key, buffer) = pending.as_mut().ok_or("附件传输未开始")?;
    if key != &id || buffer.len() != offset || offset + bytes.len() > MAX_BYTES {
        return Err("附件分块顺序或大小无效");
    }
    buffer.extend_from_slice(&bytes);
    Ok(())
}

fn take(id: &str, length: usize) -> Result<Vec<u8>, &'static str> {
    let mut pending = PENDING.lock().map_err(|_| "附件缓存不可用")?;
    let (key, bytes) = pending.as_ref().ok_or("附件传输未开始")?;
    if key != id || bytes.len() != length {
        return Err("附件传输不完整");
    }
    Ok(pending.take().unwrap().1)
}

#[cfg(target_os = "android")]
pub fn receive(body: &tauri::ipc::InvokeBody) -> Result<Vec<u8>, String> {
    let tauri::ipc::InvokeBody::Json(payload) = body else {
        return Err("附件请求无效".into());
    };
    let id = payload["transfer"].as_str().ok_or("附件标识无效")?;
    let length = payload["length"]
        .as_u64()
        .filter(|&n| n <= MAX_BYTES as u64)
        .ok_or("附件大小无效")?;
    take(id, length as usize).map_err(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_mixed_incomplete_replayed_and_oversized_chunks() {
        append("x".into(), 0, "AP8=").unwrap();
        assert!(append("y".into(), 2, "AQ==").is_err());
        assert!(append("x".into(), 1, "AQ==").is_err());
        assert!(take("x", 3).is_err());
        assert!(append("x".into(), 2, &"A".repeat(CHUNK * 2)).is_err());
        append("x".into(), 2, "AQ==").unwrap();
        assert_eq!(take("x", 3).unwrap(), [0, 255, 1]);
        assert!(take("x", 3).is_err());
        append("empty".into(), 0, "").unwrap();
        assert!(take("empty", 0).unwrap().is_empty());
    }
}
