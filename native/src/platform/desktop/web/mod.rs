//! 桌面主窗口持有资料库会话。服务只转交白名单请求，不允许浏览器调用 Tauri IPC。
mod http;
use crate::shared::storage::{files, local};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    net::{Ipv4Addr, TcpListener},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{oneshot, watch};
use tokio_rustls::{rustls, TlsAcceptor};

#[derive(Clone, Copy, Serialize, Deserialize)]
pub(crate) struct Config {
    enabled: bool,
    lan: bool,
    port: u16,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            enabled: false,
            lan: false,
            port: 9527,
        }
    }
}
#[derive(Serialize)]
pub(crate) struct Status {
    config: Config,
    local: String,
    lan: Option<String>,
    fingerprint: Option<String>,
    password: String,
    devices: Vec<Device>,
    qr: Option<String>,
}
#[derive(Serialize, Clone)]
struct Device {
    id: String,
    address: String,
    agent: String,
}
struct Access {
    password: String,
    devices: HashMap<String, (Device, Instant)>,
    failures: Vec<Instant>,
}
fn secret() -> Result<String, String> {
    let mut bytes = [0; 24];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
impl Access {
    fn prune(&mut self) {
        self.devices
            .retain(|_, (_, last)| last.elapsed() < Duration::from_secs(12 * 3600));
    }
    fn login(&mut self, password: &str, address: String, agent: String) -> Result<String, u16> {
        self.prune();
        self.failures
            .retain(|time| time.elapsed() < Duration::from_secs(60));
        if self.failures.len() >= 8 || self.devices.len() >= 32 {
            return Err(429);
        }
        if self.password != password {
            self.failures.push(Instant::now());
            return Err(401);
        }
        let token = secret().map_err(|_| 500u16)?;
        let id = secret().map_err(|_| 500u16)?;
        self.devices.insert(
            token.clone(),
            (Device { id, address, agent }, Instant::now()),
        );
        Ok(token)
    }
    fn valid(&mut self, token: &str) -> bool {
        self.prune();
        if let Some((_, at)) = self.devices.get_mut(token) {
            *at = Instant::now();
            true
        } else {
            false
        }
    }
}

struct Bridge {
    app: AppHandle,
    access: Mutex<Access>,
    pending: Mutex<HashMap<String, oneshot::Sender<Option<String>>>>,
    changes: watch::Sender<u64>,
}
impl Bridge {
    // 同时只在主窗口的同一个会话上保存，超时或窗口退出绝不报告成功。
    async fn request(&self, action: &str, data: &str) -> Result<String, u16> {
        let id = secret().map_err(|_| 500u16)?;
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id.clone(), tx);
        let sent = self.app.emit_to("main", "web-request", (&id, action, data));
        let result = if sent.is_ok() {
            tokio::time::timeout(Duration::from_secs(45), rx)
                .await
                .ok()
                .and_then(Result::ok)
                .flatten()
        } else {
            None
        };
        self.pending.lock().unwrap().remove(&id);
        result.ok_or(409)
    }
}
struct Running {
    config: Config,
    lan: Option<String>,
    fingerprint: Option<String>,
    bridge: Arc<Bridge>,
    stop: watch::Sender<bool>,
}
impl Drop for Running {
    fn drop(&mut self) {
        self.stop.send_replace(true);
    }
}
#[derive(Default)]
pub(crate) struct Service(Mutex<Option<Running>>);

fn lan_ip() -> Result<Ipv4Addr, String> {
    if_addrs::get_if_addrs()
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter_map(|i| match i.ip() {
            std::net::IpAddr::V4(ip) if ip.is_private() => Some((i.name, ip)),
            _ => None,
        })
        .min_by_key(|(name, _)| {
            !(name.starts_with("en") || name.starts_with("Wi-Fi") || name.starts_with("Ethernet"))
        })
        .map(|(_, ip)| ip)
        .ok_or_else(|| "没有可用的局域网地址".into())
}

fn tls(ip: Ipv4Addr) -> Result<(TlsAcceptor, String), String> {
    // 临时证书只留存于本次服务进程，不安装根证书，不把口令或会话放入二维码。
    let pair =
        rcgen::generate_simple_self_signed(vec![ip.to_string()]).map_err(|e| e.to_string())?;
    let fingerprint = format!("{:X}", Sha256::digest(pair.cert.der()));
    // 与证书生成共用 ring，明确选择提供者，避免不同目标合并依赖特性后自动选择失败。
    // 当前 ring 后端只提供传统 TLS 密钥交换。
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let config = rustls::ServerConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_no_client_auth()
        .with_single_cert(
            vec![pair.cert.der().clone()],
            rustls::pki_types::PrivatePkcs8KeyDer::from(pair.signing_key.serialize_der()).into(),
        )
        .map_err(|e| e.to_string())?;
    Ok((TlsAcceptor::from(Arc::new(config)), fingerprint))
}
fn local_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}
fn start(app: AppHandle, config: Config) -> Result<Running, String> {
    if config.port < 1024 {
        return Err("端口范围为 1024–65535".into());
    }
    let (stop, _) = watch::channel(false);
    let bridge = Arc::new(Bridge {
        app,
        access: Mutex::new(Access {
            password: secret()?[..12].into(),
            devices: HashMap::new(),
            failures: vec![],
        }),
        pending: Mutex::default(),
        changes: watch::channel(1).0,
    });
    let mut running = Running {
        config,
        lan: None,
        fingerprint: None,
        bridge,
        stop,
    };
    let bind = |ip| -> Result<TcpListener, String> {
        let listener =
            TcpListener::bind((ip, config.port)).map_err(|_| "无法监听此端口，请更换端口")?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        Ok(listener)
    };
    let local = bind(Ipv4Addr::LOCALHOST)?;
    if config.lan {
        let ip = lan_ip()?;
        let listener = bind(ip)?;
        let (acceptor, fingerprint) = tls(ip)?;
        running.fingerprint = Some(fingerprint);
        running.lan = Some(format!("https://{ip}:{}", config.port));
        http::serve(listener, Some(acceptor), &running);
    }
    http::serve(local, None, &running);
    Ok(running)
}
fn qr_path(url: &str) -> Option<String> {
    use qrcodegen::{QrCode, QrCodeEcc};
    let qr = QrCode::encode_text(url, QrCodeEcc::Medium).ok()?;
    let mut path = String::new();
    let size = qr.size() + 8;
    for y in 0..qr.size() {
        for x in 0..qr.size() {
            if qr.get_module(x, y) {
                path.push_str(&format!("M{} {}h1v1h-1z", x + 4, y + 4));
            }
        }
    }
    Some(format!("{size} {path}"))
}

#[tauri::command]
pub(crate) fn web_service(
    app: AppHandle,
    state: State<'_, Service>,
    action: String,
    config: Option<Config>,
    device: Option<String>,
) -> Result<Status, String> {
    let path = local::config_directory(&app)?.join("web.json");
    let mut current = state.0.lock().unwrap();
    let mut saved: Config = files::load_document(path.clone())?
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    if action == "configure" {
        let next = config.ok_or("缺少配置")?;
        // 先关闭旧监听，启动失败时保持关闭，禁止意外回退到更宽的访问范围。
        current.take();
        saved = Config {
            enabled: false,
            ..next
        };
        files::save_document_durable(path.clone(), serde_json::to_string(&saved).unwrap())?;
        if next.enabled {
            let service = start(app, next)?;
            files::save_document_durable(path, serde_json::to_string(&next).unwrap())?;
            *current = Some(service);
        }
    } else if action == "restore" && saved.enabled && current.is_none() {
        match start(app, saved) {
            Ok(service) => *current = Some(service),
            Err(error) => {
                saved.enabled = false;
                files::save_document_durable(path, serde_json::to_string(&saved).unwrap())?;
                return Err(error);
            }
        }
    }
    let Some(service) = current.as_ref() else {
        return Ok(Status {
            config: Config {
                enabled: false,
                ..saved
            },
            local: String::new(),
            lan: None,
            fingerprint: None,
            password: String::new(),
            devices: vec![],
            qr: None,
        });
    };
    let mut access = service.bridge.access.lock().unwrap();
    access.prune();
    match action.as_str() {
        "revoke" => access
            .devices
            .retain(|_, (d, _)| Some(&d.id) != device.as_ref()),
        "rotate" => {
            access.password = secret()?[..12].into();
            access.devices.clear();
            access.failures.clear();
        }
        "open" => super::links::open_url(local_url(service.config.port))?,
        _ => {}
    }
    if matches!(action.as_str(), "rotate" | "revoke") {
        service.bridge.changes.send_modify(|version| *version += 1);
    }
    Ok(Status {
        config: service.config,
        local: local_url(service.config.port),
        lan: service.lan.clone(),
        fingerprint: service.fingerprint.clone(),
        password: access.password.clone(),
        devices: access.devices.values().map(|(d, _)| d.clone()).collect(),
        qr: service.lan.as_deref().and_then(qr_path),
    })
}

#[tauri::command]
pub(crate) fn web_reply(state: State<'_, Service>, id: Option<String>, data: Option<String>) {
    if let Some(service) = state.0.lock().unwrap().as_ref() {
        if let Some(id) = id {
            if let Some(request) = service.bridge.pending.lock().unwrap().remove(&id) {
                let _ = request.send(data);
            }
        } else {
            service.bridge.changes.send_modify(|version| *version += 1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_off_and_no_secrets_in_saved_settings() {
        let defaults = Config::default();
        assert!(!defaults.enabled && !defaults.lan);
        assert_eq!(
            serde_json::to_value(defaults).unwrap(),
            serde_json::json!({"port":9527,"enabled":false,"lan":false})
        );
    }

    #[test]
    fn login_limits_expiry_and_independent_sessions() {
        let mut access = Access {
            password: secret().unwrap(),
            devices: HashMap::new(),
            failures: vec![],
        };
        let password = access.password.clone();
        let login = |access: &mut Access, password: &str| {
            access.login(password, String::new(), String::new())
        };
        let a = login(&mut access, &password).unwrap();
        let b = login(&mut access, &password).unwrap();
        assert_ne!(a, b);
        assert_ne!(a, access.devices[&a].0.id);
        access.devices.get_mut(&a).unwrap().1 -= Duration::from_secs(12 * 3600);
        assert!(!access.valid(&a));
        assert!(access.valid(&b));
        for _ in 0..8 {
            assert_eq!(login(&mut access, "wrong"), Err(401));
        }
        assert_eq!(login(&mut access, &password), Err(429));
        assert!(access.valid(&b));
    }

    #[test]
    fn network_certificate_is_ephemeral_and_qr_contains_only_the_address() {
        let ip = Ipv4Addr::new(192, 168, 1, 2);
        let (_, fingerprint) = tls(ip).unwrap();
        assert_eq!(fingerprint.len(), 64);
        assert_ne!(fingerprint, tls(ip).unwrap().1);
        assert!(qr_path(&format!("https://{ip}:9527"))
            .unwrap()
            .contains(" M"));
    }
}
