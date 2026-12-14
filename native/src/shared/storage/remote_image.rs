use std::net::{IpAddr, ToSocketAddrs};
use std::time::Duration;

const MAX_IMAGE: usize = 20 * 1024 * 1024;

fn public_address(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a, b, c, _] = v.octets();
            a > 0
                && a < 224
                && !v.is_private()
                && !v.is_loopback()
                && !v.is_link_local()
                && !v.is_documentation()
                && !matches!(
                    (a, b, c),
                    (100, 64..=127, _) | (198, 18..=19, _) | (192, 0, 0) | (192, 88, 99)
                )
        }
        IpAddr::V6(v) => {
            let [a, b, ..] = v.segments();
            (0x2000..=0x3fff).contains(&a)
                && a != 0x2002
                && !(a == 0x2001 && (b < 0x200 || b == 0xdb8))
        }
    }
}

// Only called by an explicit save action. Pin DNS for the request, without
// following a redirect or sending credentials to a second origin.
#[tauri::command]
pub async fn fetch_document_image(url: String) -> Result<tauri::ipc::Response, ()> {
    let url = reqwest::Url::parse(&url).map_err(|_| ())?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(());
    }
    let host = url.domain().ok_or(())?.to_owned();
    let domain = host.clone();
    let addr = tauri::async_runtime::spawn_blocking(move || {
        (domain.as_str(), 443)
            .to_socket_addrs()
            .ok()?
            .find(|a| public_address(a.ip()))
    })
    .await
    .map_err(|_| ())?
    .ok_or(())?;
    let client = reqwest::Client::builder()
        .no_proxy()
        .resolve(&host, addr)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|_| ())?;
    let mut response = client.get(url).send().await.map_err(|_| ())?;
    if !response.status().is_success() || response.content_length().unwrap_or(0) > MAX_IMAGE as u64
    {
        return Err(());
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        if data.len() + chunk.len() > MAX_IMAGE {
            return Err(());
        }
        data.extend_from_slice(&chunk);
    }
    if !matches!(
        data.as_slice(),
        [137, 80, 78, 71, 13, 10, 26, 10, ..]
            | [255, 216, 255, ..]
            | [71, 73, 70, 56, ..]
            | [82, 73, 70, 70, _, _, _, _, 87, 69, 66, 80, ..]
    ) {
        return Err(());
    }
    Ok(tauri::ipc::Response::new(data))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_public_image_hosts() {
        for ip in [
            "127.0.0.1",
            "0.0.0.0",
            "192.168.0.1",
            "169.254.169.254",
            "100.64.1.1",
            "::1",
            "::ffff:127.0.0.1",
            "fc00::1",
            "fe80::1",
        ] {
            assert!(!public_address(ip.parse().unwrap()));
        }
        assert!(public_address("8.8.8.8".parse().unwrap()));
    }
}
