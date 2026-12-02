use hmac::{Hmac, Mac};
use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use reqwest::{Client, Method, Response};
use serde::{Deserialize, Serialize};
use sha1::{Digest as Sha1Digest, Sha1};
use sha2::{Digest as Sha256Digest, Sha256};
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

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CosConfig {
    bucket: String,
    region: String,
    prefix: String,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CosProfile {
    #[serde(flatten)]
    config: CosConfig,
    secret_id: String,
    secret_key: String,
    token: String,
}

pub struct CosState {
    settings: Mutex<Option<CosProfile>>,
    client: Result<Client, String>,
}

impl CosState {
    pub fn new() -> Self {
        let client = Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|_| "无法初始化 COS 网络客户端".into());
        Self {
            settings: Mutex::default(),
            client,
        }
    }

    fn client(&self) -> Result<&Client, String> {
        self.client.as_ref().map_err(Clone::clone)
    }

    fn configured(&self) -> Result<std::sync::MutexGuard<'_, Option<CosProfile>>, String> {
        self.settings.lock().map_err(|_| "无法读取 COS 配置".into())
    }

    fn profile(&self, target: &str) -> Result<CosProfile, String> {
        let state = self.configured()?;
        let profile = state.as_ref().ok_or("请先配置腾讯云 COS")?;
        if profile.config.target() != target {
            return Err("COS 配置已更改，请重新操作".into());
        }
        Ok(profile.clone())
    }
}

impl CosConfig {
    fn host(&self) -> String {
        format!("{}.cos.{}.myqcloud.com", self.bucket, self.region)
    }

    fn target(&self) -> String {
        format!("{}/{}/{}", self.bucket, self.region, self.prefix)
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

impl CosProfile {
    fn validate(&self) -> Result<(), String> {
        let config = &self.config;
        if !host_label(&config.bucket)
            || !config.bucket.rsplit_once('-').is_some_and(|(name, appid)| {
                host_label(name) && !appid.is_empty() && appid.bytes().all(|c| c.is_ascii_digit())
            })
        {
            return Err("存储桶名称需要包含 APPID，例如 my-bucket-1250000000".into());
        }
        if !host_label(&config.region) {
            return Err("请填写地域代码，例如 ap-guangzhou".into());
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
            || !self.secret_id.bytes().all(|c| c.is_ascii_alphanumeric())
            || self.secret_key.is_empty()
            || self.secret_key.len() > 256
            || self.secret_key.bytes().any(|c| !c.is_ascii_graphic())
            || self.token.len() > 16384
            || self.token.bytes().any(|c| !c.is_ascii_graphic())
        {
            return Err("请检查 SecretId、SecretKey 和临时令牌".into());
        }
        Ok(())
    }
}

#[tauri::command]
pub fn cos_config(state: State<'_, CosState>) -> Result<Option<CosConfig>, String> {
    Ok(state
        .configured()?
        .as_ref()
        .map(|profile| profile.config.clone()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CosSecrets {
    secret_id: String,
    secret_key: String,
}

#[tauri::command]
pub fn cos_reveal_secrets(
    state: State<'_, CosState>,
    target: String,
) -> Result<CosSecrets, String> {
    let profile = state.profile(&target)?;
    Ok(CosSecrets {
        secret_id: profile.secret_id,
        secret_key: profile.secret_key,
    })
}

#[tauri::command]
pub fn cos_save_config(
    state: State<'_, CosState>,
    mut profile: CosProfile,
) -> Result<CosConfig, String> {
    let mut state = state.configured()?;
    profile.config.bucket = profile.config.bucket.trim().to_owned();
    profile.config.region = profile.config.region.trim().to_owned();
    profile.config.prefix = profile.config.prefix.trim().trim_matches('/').to_owned();
    if profile.config.prefix.is_empty() {
        profile.config.prefix = "motion".into();
    }
    profile.secret_id = profile.secret_id.trim().to_owned();
    profile.secret_key = profile.secret_key.trim().to_owned();
    profile.token = profile.token.trim().to_owned();
    if profile.secret_id.is_empty() && profile.secret_key.is_empty() && profile.token.is_empty() {
        let current = state.as_ref().ok_or("请填写 COS 访问密钥")?;
        profile.secret_id = current.secret_id.clone();
        profile.secret_key = current.secret_key.clone();
        profile.token = current.token.clone();
    }
    profile.validate()?;
    let config = profile.config.clone();
    *state = Some(profile);
    Ok(config)
}

#[tauri::command]
pub fn cos_disconnect(state: State<'_, CosState>) -> Result<(), String> {
    *state.configured()? = None;
    Ok(())
}

fn encoded(value: &str) -> String {
    utf8_percent_encode(value, URL_BYTES).to_string()
}

fn hex(bytes: &[u8]) -> String {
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
    profile: &CosProfile,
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
        "COS 请求超时，请重试".into()
    } else {
        "无法连接 COS，请检查网络、地域和存储桶".into()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct CosErrorBody {
    code: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CosRequestError {
    message: String,
    object_missing: bool,
}

impl From<String> for CosRequestError {
    fn from(message: String) -> Self {
        Self {
            message,
            object_missing: false,
        }
    }
}

impl From<CosRequestError> for String {
    fn from(error: CosRequestError) -> Self {
        error.message
    }
}

fn missing_response(body: &[u8], object_request: bool) -> CosRequestError {
    let code = std::str::from_utf8(body)
        .ok()
        .and_then(|xml| quick_xml::de::from_str::<CosErrorBody>(xml).ok());
    match code.as_ref().map(|error| error.code.as_str()) {
        Some("NoSuchKey") if object_request => CosRequestError {
            message: "COS 对象不存在（HTTP 404）".into(),
            object_missing: true,
        },
        Some("NoSuchBucket") => {
            String::from("COS 存储桶不存在（HTTP 404），请核对桶名和地域").into()
        }
        _ => String::from("COS 请求的资源不存在（HTTP 404）").into(),
    }
}

async fn send(
    client: &Client,
    profile: &CosProfile,
    method: Method,
    key: Option<&str>,
    query: BTreeMap<&str, String>,
    payload: Option<(&str, Vec<u8>)>,
) -> Result<Response, CosRequestError> {
    let host = profile.config.host();
    let path = key
        .map(|key| format!("/{key}"))
        .unwrap_or_else(|| "/".into());
    let url_path = path.split('/').map(encoded).collect::<Vec<_>>().join("/");
    let (_, query_string) = canonical_pairs(&query);
    let suffix = if query_string.is_empty() {
        String::new()
    } else {
        format!("?{query_string}")
    };
    let mut headers = BTreeMap::from([("host", host.clone())]);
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
    let is_head = method == Method::HEAD;
    let mut request = client
        .request(method, format!("https://{host}{url_path}{suffix}"))
        .header("authorization", auth);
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
    Err(format!("COS 请求失败（HTTP {}）{hint}", status.as_u16()).into())
}

async fn collect(mut response: Response, limit: usize) -> Result<Vec<u8>, String> {
    if response
        .content_length()
        .is_some_and(|value| value > limit as u64)
    {
        return Err("COS 对象超过可读取大小".into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if body.len() + chunk.len() > limit {
            return Err("COS 对象超过可读取大小".into());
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

fn head_key(key: &str) -> bool {
    space_path(key)
        .and_then(|path| path.strip_prefix("devices/"))
        .and_then(|path| path.strip_suffix(".json"))
        .is_some_and(word)
}

fn blob_hash(key: &str) -> Option<&str> {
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
}

#[derive(Serialize)]
pub struct SyncListPage {
    items: Vec<String>,
    next: Option<String>,
}

#[tauri::command]
pub async fn cos_sync_list(
    state: State<'_, CosState>,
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
    let mut query = BTreeMap::from([("max-keys", "100".into()), ("prefix", prefix.clone())]);
    if space.is_none() {
        query.insert("delimiter", "/".into());
    }
    if let Some(value) = marker {
        if value.len() > 1024 || !value.starts_with(&prefix) || value.chars().any(char::is_control)
        {
            return Err("同步列表位置无效".into());
        }
        query.insert("marker", value);
    }
    let response = send(state.client()?, &profile, Method::GET, None, query, None).await?;
    let bytes = collect(response, 1024 * 1024).await?;
    let xml = std::str::from_utf8(&bytes).map_err(|_| "COS 同步列表格式无效")?;
    let listing: ListObjects = quick_xml::de::from_str(xml).map_err(|_| "无法读取 COS 同步列表")?;
    let next = if listing.is_truncated {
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
    } else {
        None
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
pub async fn cos_sync_has_asset(
    state: State<'_, CosState>,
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
pub async fn cos_sync_get(
    state: State<'_, CosState>,
    target: String,
    key: String,
) -> Result<IpcResponse, CosRequestError> {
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
        return Err(String::from("COS 同步对象校验失败").into());
    }
    Ok(IpcResponse::new(bytes))
}

fn request_header<'a>(request: &'a Request<'_>, key: &str) -> Result<&'a str, String> {
    request
        .headers()
        .get(key)
        .and_then(|header| header.to_str().ok())
        .ok_or_else(|| "COS 同步参数无效".into())
}

#[tauri::command]
pub async fn cos_sync_put(state: State<'_, CosState>, request: Request<'_>) -> Result<(), String> {
    let target = request_header(&request, "x-motion-target")?;
    let header = request_header(&request, "x-motion-key")?;
    let key = percent_decode_str(header)
        .decode_utf8()
        .map_err(|_| "COS 同步参数无效")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("COS 同步数据无效".into());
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
        let profile = CosProfile {
            config: CosConfig {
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
        let headers = BTreeMap::from([("host", profile.config.host())]);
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
