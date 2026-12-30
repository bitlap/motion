use super::{Bridge, Running};
use crate::shared::storage::local;
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    body::{Bytes, Incoming},
    server::conn::http1,
    service::service_fn,
    Method, Request, Response,
};
use hyper_util::rt::TokioIo;
use sha2::{Digest, Sha256};
use std::{
    convert::Infallible,
    net::{Ipv4Addr, TcpListener},
    sync::Arc,
    time::Duration,
};
use tokio::{sync::Semaphore, time::timeout};
use tokio_rustls::TlsAcceptor;

type Reply = Response<Full<Bytes>>;
fn reply(code: u16, kind: &str, data: impl Into<Bytes>) -> Reply {
    Response::builder().status(code).header("content-type",kind)
        .header("x-content-type-options","nosniff").header("referrer-policy","no-referrer")
        .header("cache-control","no-store").header("cross-origin-resource-policy","same-origin")
        .header("content-security-policy","default-src 'self'; connect-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; object-src 'none'; media-src 'self' blob:; frame-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        .body(Full::new(data.into())).unwrap()
}
fn json(body: String) -> Reply {
    reply(200, "application/json", body)
}

fn allow(path: &str) -> bool {
    matches!(path, "/" | "/index.html" | "/motion.svg")
        || (path.starts_with("/assets/")
            && path[8..]
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
            && !path.contains(".."))
}
fn static_file(bridge: &Bridge, path: &str) -> Result<Reply, u16> {
    if !allow(path) {
        return Err(404);
    }
    let index = path == "/" || path == "/index.html";
    let name = if index { "index.html" } else { &path[1..] };
    let asset = bridge.app.asset_resolver().get(name.into()).ok_or(404u16)?;
    if index {
        let html = String::from_utf8_lossy(asset.bytes()).replace(
            "<head>",
            "<head><meta name=\"motion-hosted\" content=\"1\">",
        );
        return Ok(reply(200, "text/html; charset=utf-8", html));
    }
    if asset.mime_type().starts_with("text/html") {
        return Err(404);
    }
    Ok(reply(200, asset.mime_type(), asset.bytes().to_vec()))
}

struct Peer {
    bridge: Arc<Bridge>,
    host: String,
    origin: String,
    ip: Ipv4Addr,
}
async fn handle(req: Request<Incoming>, peer: &Peer) -> Result<Reply, u16> {
    let (parts, body) = req.into_parts();
    let header = |name: &str| {
        parts
            .headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
    };
    let bridge = &peer.bridge;
    // 仅响应实际绑定的地址和同源请求，静态资源也不能通过其他 Host 获取。
    if header("host") != peer.host {
        return Err(403);
    }
    let path = parts.uri.path();
    if parts.method == Method::GET {
        return static_file(bridge, path);
    }
    if parts.method != Method::POST
        || header("origin") != peer.origin
        || header("x-motion-web") != "1"
    {
        return Err(403);
    }
    let login = path == "/api/login";
    let token = header("authorization")
        .strip_prefix("Bearer ")
        .unwrap_or("");
    if !login && !bridge.access.lock().unwrap().valid(token) {
        return Err(401);
    }
    let limit = if login {
        256
    } else if path.starts_with("/api/put/") {
        32 * 1024 * 1024
    } else if path == "/api/save" {
        96 * 1024 * 1024
    } else {
        1024
    };
    let data = timeout(Duration::from_secs(90), Limited::new(body, limit).collect())
        .await
        .map_err(|_| 408u16)?
        .map_err(|_| 413u16)?
        .to_bytes();
    let text = || std::str::from_utf8(&data).map_err(|_| 400u16);
    if login {
        let agent = header("user-agent").chars().take(180).collect();
        let session = bridge
            .access
            .lock()
            .unwrap()
            .login(text()?, peer.ip.to_string(), agent)?;
        return Ok(json(serde_json::to_string(&session).unwrap()));
    }
    if !bridge.access.lock().unwrap().valid(token) {
        return Err(401);
    }
    if path == "/api/logout" {
        bridge.access.lock().unwrap().devices.remove(token);
        return Ok(json("true".into()));
    }
    if path == "/api/watch" {
        let mut rx = bridge.changes.subscribe();
        if text()? == rx.borrow().to_string() {
            let _ = timeout(Duration::from_secs(18), rx.changed()).await;
        }
        if !bridge.access.lock().unwrap().valid(token) {
            return Err(401);
        }
        return Ok(json(bridge.changes.borrow().to_string()));
    }
    if let Some(id) = path
        .strip_prefix("/api/get/")
        .or_else(|| path.strip_prefix("/api/put/"))
    {
        if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(400);
        }
        let id = id.to_owned();
        let write = path.starts_with("/api/put/");
        let app = bridge.app.clone();
        return tokio::task::spawn_blocking(move || {
            if write {
                if format!("{:x}", Sha256::digest(&data)) != id {
                    return Err(400u16);
                }
                local::store_asset(&app, &id, &data).map_err(|_| 500u16)?;
                Ok(json("true".into()))
            } else {
                let bytes = local::asset_bytes(&app, &id).map_err(|_| 404u16)?;
                Ok(reply(200, "application/octet-stream", bytes))
            }
        })
        .await
        .map_err(|_| 500u16)?;
    }
    match path {
        "/api/catalog" | "/api/read" | "/api/save" => {
            bridge.request(&path[5..], text()?).await.map(json)
        }
        _ => Err(404),
    }
}

pub(super) fn serve(listener: TcpListener, tls: Option<TlsAcceptor>, running: &Running) {
    let host = listener.local_addr().unwrap().to_string();
    let origin = format!("{}://{host}", if tls.is_some() { "https" } else { "http" });
    let bridge = running.bridge.clone();
    let mut stop = running.stop.subscribe();
    tauri::async_runtime::spawn(async move {
        let Ok(listener) = tokio::net::TcpListener::from_std(listener) else {
            return;
        };
        let connections = Arc::new(Semaphore::new(48));
        loop {
            let incoming = tokio::select! {_ = stop.changed()=>break,r=listener.accept()=>r};
            let Ok((stream, std::net::SocketAddr::V4(addr))) = incoming else {
                break;
            };
            if tls.is_some() && !addr.ip().is_private() {
                continue;
            }
            let Ok(permit) = connections.clone().try_acquire_owned() else {
                continue;
            };
            let peer = Arc::new(Peer {
                bridge: bridge.clone(),
                ip: *addr.ip(),
                host: host.clone(),
                origin: origin.clone(),
            });
            let mut shutdown = stop.clone();
            let acceptor = tls.clone();
            tokio::spawn(async move {
                let _permit = permit;
                let connection = async move {
                    let io: Box<dyn Stream> = if let Some(acceptor) = acceptor {
                        let Ok(Ok(stream)) =
                            timeout(Duration::from_secs(10), acceptor.accept(stream)).await
                        else {
                            return;
                        };
                        Box::new(stream)
                    } else {
                        Box::new(stream)
                    };
                    let _ = http1::Builder::new()
                        .keep_alive(true)
                        .serve_connection(
                            TokioIo::new(io),
                            service_fn(move |req| {
                                let peer = peer.clone();
                                async move {
                                    Ok::<_, Infallible>(
                                        handle(req, &peer)
                                            .await
                                            .unwrap_or_else(|e| reply(e, "text/plain", "")),
                                    )
                                }
                            }),
                        )
                        .await;
                };
                tokio::select! {_ = shutdown.changed()=>{},_ = timeout(Duration::from_secs(300),connection)=>{}}
            });
        }
    });
}
trait Stream: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send {}
impl<T: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send> Stream for T {}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn assets_are_flat_and_never_resolve_filesystem_paths() {
        assert!(allow("/assets/index-B09_x.js"));
        for path in [
            "/../secrets",
            "/sw.js",
            "/assets/..",
            "/assets/%2e%2e",
            "/assets/a/b",
            "/api/catalog",
        ] {
            assert!(!allow(path))
        }
    }
}
