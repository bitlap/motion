use crate::s3;
use hmac::{Hmac, Mac};
use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use reqwest::{Client, Method, Response, Url};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use sha2::Sha256;
use std::{
    collections::BTreeMap,
    fmt::Write,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    ipc::{InvokeBody, Request, Response as IpcResponse},
    State,
};

const LIMIT: usize = 256 * 1024 * 1024;
const URL_BYTES: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'~');

#[derive(Clone, Copy, Default, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StorageProvider {
    #[default]
    Cos,
    S3,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageConfig {
    #[serde(default)]
    provider: StorageProvider,
    #[serde(default)]
    endpoint: String,
    #[serde(default)]
    path_style: bool,
    bucket: String,
    region: String,
    prefix: String,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageProfile {
    #[serde(flatten)]
    config: StorageConfig,
    secret_id: String,
    secret_key: String,
    token: String,
}

#[derive(Default)]
struct Profiles {
    active: Option<StorageProvider>,
    profiles: BTreeMap<StorageProvider, StorageProfile>,
}

#[derive(Serialize)]
pub struct StorageConnections {
    active: Option<StorageProvider>,
    cos: Option<StorageConfig>,
    s3: Option<StorageConfig>,
}

impl Profiles {
    fn connections(&self) -> StorageConnections {
        let config = |provider| {
            self.profiles
                .get(&provider)
                .map(|profile| profile.config.clone())
        };
        StorageConnections {
            active: self.active,
            cos: config(StorageProvider::Cos),
            s3: config(StorageProvider::S3),
        }
    }
}

pub struct StorageState {
    settings: Mutex<Profiles>,
    client: Result<Client, String>,
}

impl StorageState {
    pub fn new() -> Self {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|_| "无法初始化对象存储网络客户端".into());
        Self {
            settings: Mutex::default(),
            client,
        }
    }

    fn client(&self) -> Result<&Client, String> {
        self.client.as_ref().map_err(Clone::clone)
    }

    fn configured(&self) -> Result<std::sync::MutexGuard<'_, Profiles>, String> {
        self.settings
            .lock()
            .map_err(|_| "无法读取云同步配置".into())
    }

    fn profile(&self, target: &str) -> Result<StorageProfile, String> {
        let state = self.configured()?;
        let profile = state
            .active
            .and_then(|provider| state.profiles.get(&provider))
            .ok_or("请先配置云同步")?;
        if profile.config.target() != target {
            return Err("云同步配置已更改，请重新操作".into());
        }
        Ok(profile.clone())
    }
}

impl StorageConfig {
    fn cos_host(&self) -> String {
        format!("{}.cos.{}.myqcloud.com", self.bucket, self.region)
    }

    fn target(&self) -> String {
        match self.provider {
            StorageProvider::Cos => format!("{}/{}/{}", self.bucket, self.region, self.prefix),
            StorageProvider::S3 => format!(
                "s3:{}",
                serde_json::json!([
                    self.endpoint,
                    self.bucket,
                    self.region,
                    self.prefix,
                    self.path_style
                ])
            ),
        }
    }

    fn same_credential_destination(&self, saved: &Self) -> bool {
        self.provider == saved.provider
            && (self.provider == StorageProvider::Cos
                || (self.endpoint == saved.endpoint
                    && self.path_style == saved.path_style
                    && (self.path_style || self.bucket == saved.bucket)))
    }

    fn listing_query(&self, prefix: String, max_keys: &str) -> BTreeMap<&'static str, String> {
        let mut query = BTreeMap::from([("prefix", prefix), ("max-keys", max_keys.into())]);
        if self.provider == StorageProvider::S3 {
            query.insert("list-type", "2".into());
        }
        query
    }
}

fn host_label(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 63
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value.as_bytes()[value.len() - 1].is_ascii_alphanumeric()
        && value
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

impl StorageProfile {
    fn validate(&self) -> Result<(), String> {
        let config = &self.config;
        if config.provider == StorageProvider::Cos
            && (!host_label(&config.bucket)
                || !config.bucket.rsplit_once('-').is_some_and(|(name, appid)| {
                    host_label(name)
                        && !appid.is_empty()
                        && appid.bytes().all(|c| c.is_ascii_digit())
                }))
        {
            return Err("存储桶名称需要包含 APPID，例如 my-bucket-1250000000".into());
        }
        if config.provider == StorageProvider::S3
            && (!(3..=63).contains(&config.bucket.len())
                || !config.bucket.split('.').all(host_label)
                || config.bucket.parse::<std::net::Ipv4Addr>().is_ok())
        {
            return Err("请填写有效的 S3 存储桶名称".into());
        }
        if !host_label(&config.region) {
            return Err("请填写有效的地域代码".into());
        }
        if config.prefix.len() > 180
            || !config.prefix.split('/').all(|part| {
                !part.is_empty()
                    && part != "."
                    && part != ".."
                    && part
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
            })
        {
            return Err("目录前缀请使用字母、数字、点、下划线、连字符和斜线".into());
        }
        if self.secret_id.is_empty()
            || self.secret_id.len() > 128
            || !self.secret_id.bytes().all(|c| {
                c.is_ascii_alphanumeric()
                    || (config.provider == StorageProvider::S3 && b"-_.".contains(&c))
            })
            || self.secret_key.is_empty()
            || self.secret_key.len() > 256
            || self.secret_key.bytes().any(|c| !c.is_ascii_graphic())
            || self.token.len() > 16384
            || self.token.bytes().any(|c| !c.is_ascii_graphic())
        {
            return Err("请检查访问密钥和临时令牌".into());
        }
        Ok(())
    }
}

#[tauri::command]
pub fn storage_connections(state: State<'_, StorageState>) -> Result<StorageConnections, String> {
    Ok(state.configured()?.connections())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageSecrets {
    secret_id: String,
    secret_key: String,
}

#[tauri::command]
pub fn storage_reveal_secrets(
    state: State<'_, StorageState>,
    provider: StorageProvider,
    target: String,
) -> Result<StorageSecrets, String> {
    let profiles = state.configured()?;
    let profile = profiles
        .profiles
        .get(&provider)
        .filter(|profile| profile.config.target() == target)
        .ok_or("云同步配置已更改，请重新操作")?;
    Ok(StorageSecrets {
        secret_id: profile.secret_id.clone(),
        secret_key: profile.secret_key.clone(),
    })
}

fn prepare_profile(
    profiles: &Profiles,
    mut profile: StorageProfile,
) -> Result<StorageProfile, String> {
    profile.config.bucket = profile.config.bucket.trim().to_owned();
    profile.config.region = profile.config.region.trim().to_owned();
    profile.config.prefix = profile.config.prefix.trim().trim_matches('/').to_owned();
    if profile.config.prefix.is_empty() {
        profile.config.prefix = "motion".into();
    }
    if profile.config.provider == StorageProvider::S3 {
        profile.config.endpoint =
            s3::endpoint(&profile.config.endpoint, profile.config.path_style)?;
        if profile.config.region.is_empty() {
            profile.config.region = "us-east-1".into();
        }
    } else {
        profile.config.endpoint.clear();
        profile.config.path_style = false;
    }
    profile.secret_id = profile.secret_id.trim().to_owned();
    profile.secret_key = profile.secret_key.trim().to_owned();
    profile.token = profile.token.trim().to_owned();
    if profile.secret_id.is_empty() && profile.secret_key.is_empty() && profile.token.is_empty() {
        let current = profiles
            .profiles
            .get(&profile.config.provider)
            .filter(|saved| profile.config.same_credential_destination(&saved.config))
            .ok_or("请填写此连接的访问密钥")?;
        profile.secret_id = current.secret_id.clone();
        profile.secret_key = current.secret_key.clone();
        profile.token = current.token.clone();
    }
    profile.validate()?;
    Ok(profile)
}

#[tauri::command]
pub fn storage_save_config(
    state: State<'_, StorageState>,
    profile: StorageProfile,
) -> Result<StorageConnections, String> {
    let mut profiles = state.configured()?;
    let profile = prepare_profile(&profiles, profile)?;
    let provider = profile.config.provider;
    profiles.profiles.insert(provider, profile);
    profiles.active = Some(provider);
    Ok(profiles.connections())
}

#[tauri::command]
pub fn storage_disconnect(
    state: State<'_, StorageState>,
    provider: StorageProvider,
) -> Result<StorageConnections, String> {
    let mut profiles = state.configured()?;
    profiles.profiles.remove(&provider);
    if profiles.active == Some(provider) {
        profiles.active = None;
    }
    Ok(profiles.connections())
}

#[tauri::command]
pub async fn storage_check_config(
    state: State<'_, StorageState>,
    profile: StorageProfile,
) -> Result<(), String> {
    let profile = {
        let profiles = state.configured()?;
        prepare_profile(&profiles, profile)?
    };
    let query = profile
        .config
        .listing_query(sync_key(&profile.config.prefix, ""), "1");
    read_listing(state.client()?, &profile, query).await?;
    Ok(())
}

pub(super) fn encoded(value: &str) -> String {
    utf8_percent_encode(value, URL_BYTES).to_string()
}

pub(super) fn hex(bytes: &[u8]) -> String {
    let mut result = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(result, "{byte:02x}");
    }
    result
}

fn hmac(key: &[u8], text: &str) -> String {
    let mut mac = Hmac::<Sha1>::new_from_slice(key).expect("HMAC accepts any key length");
    mac.update(text.as_bytes());
    hex(&mac.finalize().into_bytes())
}

fn canonical_pairs(values: &BTreeMap<&str, String>) -> (String, String) {
    let names = values.keys().copied().collect::<Vec<_>>().join(";");
    let pairs = values
        .iter()
        .map(|(key, value)| format!("{key}={}", encoded(value)))
        .collect::<Vec<_>>()
        .join("&");
    (names, pairs)
}

fn authorization(
    profile: &StorageProfile,
    method: &Method,
    path: &str,
    query: &BTreeMap<&str, String>,
    headers: &BTreeMap<&str, String>,
    now: u64,
) -> String {
    let time = format!("{};{}", now.saturating_sub(30), now + 600);
    let sign_key = hmac(profile.secret_key.as_bytes(), &time);
    let (params, query) = canonical_pairs(query);
    let (signed_headers, headers) = canonical_pairs(headers);
    let canonical = format!(
        "{}\n{path}\n{query}\n{headers}\n",
        method.as_str().to_ascii_lowercase()
    );
    let hash = hex(&Sha1::digest(canonical.as_bytes()));
    let to_sign = format!("sha1\n{time}\n{hash}\n");
    let signature = hmac(sign_key.as_bytes(), &to_sign);
    format!("q-sign-algorithm=sha1&q-ak={}&q-sign-time={time}&q-key-time={time}&q-header-list={signed_headers}&q-url-param-list={params}&q-signature={signature}", profile.secret_id)
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "云存储请求超时，请重试".into()
    } else {
        "无法连接云存储，请检查网络、端点、地域和存储桶".into()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct StorageErrorBody {
    code: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageRequestError {
    message: String,
    object_missing: bool,
}

impl From<String> for StorageRequestError {
    fn from(message: String) -> Self {
        Self {
            message,
            object_missing: false,
        }
    }
}

impl From<StorageRequestError> for String {
    fn from(error: StorageRequestError) -> Self {
        error.message
    }
}

fn missing_response(body: &[u8], object_request: bool) -> StorageRequestError {
    let code = std::str::from_utf8(body)
        .ok()
        .and_then(|xml| quick_xml::de::from_str::<StorageErrorBody>(xml).ok());
    match code.as_ref().map(|error| error.code.as_str()) {
        Some("NoSuchKey") if object_request => StorageRequestError {
            message: "云端对象不存在（HTTP 404）".into(),
            object_missing: true,
        },
        Some("NoSuchBucket") => {
            String::from("云端存储桶不存在（HTTP 404），请核对桶名、端点和地域").into()
        }
        _ => String::from("云端请求的资源不存在（HTTP 404）").into(),
    }
}

async fn send(
    client: &Client,
    profile: &StorageProfile,
    method: Method,
    key: Option<&str>,
    query: BTreeMap<&str, String>,
    payload: Option<(&str, Vec<u8>)>,
) -> Result<Response, StorageRequestError> {
    let (_, query_string) = canonical_pairs(&query);
    let (url, auth, headers) = match profile.config.provider {
        StorageProvider::Cos => {
            let host = profile.config.cos_host();
            let path = key.map_or_else(|| "/".into(), |key| format!("/{key}"));
            let url_path = path.split('/').map(encoded).collect::<Vec<_>>().join("/");
            let mut url = Url::parse(&format!("https://{host}{url_path}"))
                .map_err(|_| "COS 请求地址无效".to_owned())?;
            url.set_query((!query_string.is_empty()).then_some(&query_string));
            let mut headers = BTreeMap::from([("host", host)]);
            if let Some((content_type, bytes)) = &payload {
                headers.insert("content-type", (*content_type).to_owned());
                headers.insert("x-cos-meta-sha256", hex(&Sha256::digest(bytes)));
            }
            if !profile.token.is_empty() {
                headers.insert("x-cos-security-token", profile.token.clone());
            }
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| String::from("系统时间无效"))?
                .as_secs();
            let auth = authorization(profile, &method, &path, &query, &headers, now);
            (url, auth, headers)
        }
        StorageProvider::S3 => {
            let config = &profile.config;
            let url = s3::request_url(
                &config.endpoint,
                &config.bucket,
                config.path_style,
                key,
                &query_string,
            )?;
            let mut headers = s3::headers(
                &url,
                payload.as_ref().map_or(&[], |(_, bytes)| bytes.as_slice()),
                &profile.token,
                time::OffsetDateTime::now_utc(),
            );
            if let Some((content_type, _)) = &payload {
                headers.insert("content-type", (*content_type).to_owned());
            }
            let auth = s3::authorization(
                &method,
                &url,
                &headers,
                &config.region,
                &profile.secret_id,
                &profile.secret_key,
            );
            (url, auth, headers)
        }
    };
    let is_head = method == Method::HEAD;
    let mut request = client.request(method, url).header("authorization", auth);
    for (key, value) in headers {
        request = request.header(key, value);
    }
    if let Some((_, bytes)) = payload {
        request = request.body(bytes);
    }
    let response = request.send().await.map_err(network_error)?;
    let status = response.status();
    if status.is_success() || (is_head && status.as_u16() == 404) {
        return Ok(response);
    }
    if status.as_u16() == 404 {
        let body = collect(response, 16 * 1024).await.unwrap_or_default();
        return Err(missing_response(&body, key.is_some()));
    }
    let hint = match status.as_u16() {
        401 | 403 => "。请检查密钥、临时令牌有效期以及访问权限",
        _ => "，请确认配置或稍后重试",
    };
    Err(format!("云存储请求失败（HTTP {}）{hint}", status.as_u16()).into())
}

async fn collect(mut response: Response, limit: usize) -> Result<Vec<u8>, String> {
    if response
        .content_length()
        .is_some_and(|value| value > limit as u64)
    {
        return Err("云端对象超过可读取大小".into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if body.len() + chunk.len() > limit {
            return Err("云端对象超过可读取大小".into());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn word(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
}

fn hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

fn space_id(value: &str) -> bool {
    word(value) && !matches!(value, "default" | "sync-v1" | "assets")
}

fn space_path(key: &str) -> Option<&str> {
    key.split_once('/')
        .and_then(|(id, path)| space_id(id).then_some(path))
}

pub(crate) fn head_key(key: &str) -> bool {
    space_path(key)
        .and_then(|path| path.strip_prefix("devices/"))
        .and_then(|path| path.strip_suffix(".json"))
        .is_some_and(word)
}

pub(crate) fn blob_hash(key: &str) -> Option<&str> {
    asset_hash(key).or_else(|| {
        space_path(key)?
            .strip_prefix("workspaces/")
            .filter(|id| hash(id))
    })
}

fn asset_hash(key: &str) -> Option<&str> {
    key.strip_prefix("assets/")
        .or_else(|| space_path(key)?.strip_prefix("assets/"))
        .filter(|id| hash(id))
}

fn sync_key(prefix: &str, key: &str) -> String {
    format!("{prefix}/{key}")
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct ListObject {
    key: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct ListPrefix {
    prefix: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct ListObjects {
    #[serde(rename = "Contents", default)]
    contents: Vec<ListObject>,
    #[serde(rename = "CommonPrefixes", default)]
    prefixes: Vec<ListPrefix>,
    #[serde(default)]
    is_truncated: bool,
    next_marker: Option<String>,
    next_continuation_token: Option<String>,
}

#[derive(Serialize)]
pub struct SyncListPage {
    items: Vec<String>,
    next: Option<String>,
}

async fn read_listing(
    client: &Client,
    profile: &StorageProfile,
    query: BTreeMap<&str, String>,
) -> Result<ListObjects, String> {
    let response = send(client, profile, Method::GET, None, query, None).await?;
    let bytes = collect(response, 1024 * 1024).await?;
    let xml = std::str::from_utf8(&bytes).map_err(|_| "云同步列表格式无效")?;
    parse_listing(xml)
}

fn parse_listing(xml: &str) -> Result<ListObjects, String> {
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    loop {
        match reader.read_event() {
            Ok(quick_xml::events::Event::Start(tag) | quick_xml::events::Event::Empty(tag))
                if tag.local_name().as_ref() == "ListBucketResult" =>
            {
                break
            }
            Ok(quick_xml::events::Event::Decl(_) | quick_xml::events::Event::Comment(_)) => {}
            _ => return Err("端点未返回有效的对象存储列表".into()),
        }
    }
    quick_xml::de::from_str(xml).map_err(|_| "无法读取云同步列表".into())
}

#[tauri::command]
pub async fn storage_sync_list(
    state: State<'_, StorageState>,
    target: String,
    space: Option<String>,
    marker: Option<String>,
) -> Result<SyncListPage, String> {
    let profile = state.profile(&target)?;
    let root = sync_key(&profile.config.prefix, "");
    let prefix = match space.as_deref() {
        Some(id) if space_id(id) => format!("{root}{id}/devices/"),
        Some(_) => return Err("项目空间 ID 无效".into()),
        None => root.clone(),
    };
    let is_s3 = profile.config.provider == StorageProvider::S3;
    let mut query = profile.config.listing_query(prefix.clone(), "100");
    if space.is_none() {
        query.insert("delimiter", "/".into());
    }
    if let Some(value) = marker {
        let valid = !value.is_empty()
            && !value.chars().any(char::is_control)
            && if is_s3 {
                value.len() <= 8192
            } else {
                value.len() <= 1024 && value.starts_with(&prefix)
            };
        if !valid {
            return Err("同步列表位置无效".into());
        }
        query.insert(
            if is_s3 {
                "continuation-token"
            } else {
                "marker"
            },
            value,
        );
    }
    let listing = read_listing(state.client()?, &profile, query).await?;
    let next = if !listing.is_truncated {
        None
    } else if is_s3 {
        Some(
            listing
                .next_continuation_token
                .filter(|value| !value.is_empty())
                .ok_or("S3 同步列表缺少分页令牌")?,
        )
    } else {
        Some(
            listing
                .next_marker
                .filter(|value| !value.is_empty())
                .or_else(|| {
                    listing
                        .contents
                        .iter()
                        .map(|entry| &entry.key)
                        .chain(listing.prefixes.iter().map(|entry| &entry.prefix))
                        .max()
                        .cloned()
                })
                .ok_or("COS 同步列表缺少分页位置")?,
        )
    };
    let items = if space.is_some() {
        listing
            .contents
            .into_iter()
            .filter_map(|entry| {
                entry.key.strip_prefix(&prefix)?;
                let key = entry.key.strip_prefix(&root)?;
                head_key(key).then(|| key.to_owned())
            })
            .collect()
    } else {
        listing
            .prefixes
            .into_iter()
            .filter_map(|entry| {
                let id = entry.prefix.strip_prefix(&root)?.strip_suffix('/')?;
                space_id(id).then(|| id.to_owned())
            })
            .collect()
    };
    Ok(SyncListPage { items, next })
}

#[tauri::command]
pub async fn storage_sync_has_asset(
    state: State<'_, StorageState>,
    target: String,
    key: String,
) -> Result<bool, String> {
    if asset_hash(&key).is_none() {
        return Err("附件 ID 无效".into());
    }
    let profile = state.profile(&target)?;
    let key = sync_key(&profile.config.prefix, &key);
    let response = send(
        state.client()?,
        &profile,
        Method::HEAD,
        Some(&key),
        BTreeMap::new(),
        None,
    )
    .await?;
    Ok(response.status().is_success())
}

#[tauri::command]
pub async fn storage_sync_get(
    state: State<'_, StorageState>,
    target: String,
    key: String,
) -> Result<IpcResponse, StorageRequestError> {
    let expected = blob_hash(&key);
    let head = head_key(&key);
    if expected.is_none() && !head {
        return Err(String::from("同步对象标识无效").into());
    }
    let profile = state.profile(&target)?;
    let remote = sync_key(&profile.config.prefix, &key);
    let response = send(
        state.client()?,
        &profile,
        Method::GET,
        Some(&remote),
        BTreeMap::new(),
        None,
    )
    .await?;
    let bytes = collect(response, if head { 128 * 1024 } else { LIMIT }).await?;
    if expected.is_some_and(|id| id != hex(&Sha256::digest(&bytes))) {
        return Err(String::from("云端同步对象校验失败").into());
    }
    Ok(IpcResponse::new(bytes))
}

fn request_header<'a>(request: &'a Request<'_>, key: &str) -> Result<&'a str, String> {
    request
        .headers()
        .get(key)
        .and_then(|header| header.to_str().ok())
        .ok_or_else(|| "云同步参数无效".into())
}

#[tauri::command]
pub async fn storage_sync_put(
    state: State<'_, StorageState>,
    request: Request<'_>,
) -> Result<(), String> {
    let target = request_header(&request, "x-motion-target")?;
    let header = request_header(&request, "x-motion-key")?;
    let key = percent_decode_str(header)
        .decode_utf8()
        .map_err(|_| "云同步参数无效")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("云同步数据无效".into());
    };
    let head = head_key(&key);
    let expected = blob_hash(&key);
    if (expected.is_none() && !head) || bytes.len() > if head { 128 * 1024 } else { LIMIT } {
        return Err("同步对象无效或超过大小限制".into());
    }
    if expected.is_some_and(|id| id != hex(&Sha256::digest(bytes))) {
        return Err("同步数据校验失败".into());
    }
    let profile = state.profile(target)?;
    let remote = sync_key(&profile.config.prefix, &key);
    let mime = if asset_hash(&key).is_some() {
        "application/octet-stream"
    } else {
        "application/json"
    };
    send(
        state.client()?,
        &profile,
        Method::PUT,
        Some(&remote),
        BTreeMap::new(),
        Some((mime, bytes.clone())),
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_s3_pages_and_rejects_non_s3_success_responses() {
        let listing = parse_listing(concat!(
            r#"<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">"#,
            "<IsTruncated>true</IsTruncated><NextContinuationToken>next+/=</NextContinuationToken>",
            "<CommonPrefixes><Prefix>motion/default/</Prefix></CommonPrefixes></ListBucketResult>",
        )).unwrap();
        assert!(listing.is_truncated);
        assert_eq!(listing.next_continuation_token.as_deref(), Some("next+/="));
        assert_eq!(listing.prefixes[0].prefix, "motion/default/");
        assert!(parse_listing("<html><title>Storage dashboard</title></html>").is_err());
    }

    #[test]
    fn distinguishes_missing_objects_from_missing_buckets() {
        assert!(missing_response(b"<Error><Code>NoSuchKey</Code></Error>", true).object_missing);
        assert!(!missing_response(b"<Error><Code>NoSuchKey</Code></Error>", false).object_missing);
        assert!(
            !missing_response(b"<Error><Code>NoSuchBucket</Code></Error>", true).object_missing
        );
        assert!(!missing_response(b"<html>404</html>", true).object_missing);
    }

    #[test]
    fn signs_the_sorted_cos_list_query() {
        let profile = StorageProfile {
            config: StorageConfig {
                provider: StorageProvider::Cos,
                endpoint: String::new(),
                path_style: false,
                bucket: "sample-1250000000".into(),
                region: "ap-guangzhou".into(),
                prefix: "motion".into(),
            },
            secret_id: "TestId".into(),
            secret_key: "test-secret".into(),
            token: String::new(),
        };
        let query = BTreeMap::from([
            ("prefix", sync_key(&profile.config.prefix, "")),
            ("delimiter", "/".into()),
            ("max-keys", "100".into()),
        ]);
        let headers = BTreeMap::from([("host", profile.config.cos_host())]);
        assert_eq!(
            canonical_pairs(&query).1,
            "delimiter=%2F&max-keys=100&prefix=motion%2F"
        );
        assert_eq!(
            authorization(&profile, &Method::GET, "/", &query, &headers, 1_700_000_000),
            "q-sign-algorithm=sha1&q-ak=TestId&q-sign-time=1699999970;1700000600&q-key-time=1699999970;1700000600&q-header-list=host&q-url-param-list=delimiter;max-keys;prefix&q-signature=36f9106df064ac9828b89da2cc1ec19cae02db49"
        );
    }

    #[test]
    fn reads_cos_listing_and_limits_sync_objects_to_the_namespace() {
        let xml = r#"<ListBucketResult xmlns="http://cos.myqcloud.com/doc/2006-03-01/">
            <IsTruncated>true</IsTruncated><NextMarker>motion/space-1/devices/device-1.json</NextMarker>
            <Contents><Key>motion/space-1/devices/device-1.json</Key><ETag>"digest"</ETag></Contents>
            <CommonPrefixes><Prefix>motion/space-1/</Prefix></CommonPrefixes>
        </ListBucketResult>"#;
        let list: ListObjects = quick_xml::de::from_str(xml).unwrap();
        assert_eq!(list.prefixes[0].prefix, sync_key("motion", "space-1/"));
        let key = list.contents[0]
            .key
            .strip_prefix(&sync_key("motion", ""))
            .unwrap();
        assert!(head_key(key));
        assert!(list.is_truncated);
        assert_eq!(
            list.next_marker.as_deref(),
            Some(list.contents[0].key.as_str())
        );
        assert!(!head_key("../devices/device.json"));
        assert!(!head_key("default/devices/device.json"));
        assert!(!head_key("sync-v1/devices/device.json"));
        assert!(!head_key("项目空间/devices/device.json"));
        assert!(!head_key("private/settings.json"));
        assert!(head_key(
            "1c796cdd-fdfe-422a-8a10-820d4d9df71f/devices/device-1.json"
        ));
        assert!(!head_key("space-1/devices/../../device.json"));
        assert!(blob_hash(&format!("space-1/assets/{}", "0".repeat(64))).is_some());
        assert!(blob_hash(&format!("assets/{}", "0".repeat(64))).is_some());
    }
}
