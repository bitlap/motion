//! COS / S3 请求签名、HTTP 发送、响应大小限制和错误分类。
use super::config::{StorageProfile, StorageProvider};
use crate::shared::sync::{
    encoding::{encoded, hex},
    s3,
};
use hmac::{Hmac, Mac};
use reqwest::{Client, Method, Response, Url};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use sha2::Sha256;
use std::{
    collections::BTreeMap,
    time::{SystemTime, UNIX_EPOCH},
};

fn hmac(key: &[u8], text: &str) -> String {
    let mut mac = Hmac::<Sha1>::new_from_slice(key).expect("HMAC accepts any key length");
    mac.update(text.as_bytes());
    hex(&mac.finalize().into_bytes())
}

pub(super) fn canonical_pairs(values: &BTreeMap<&str, String>) -> (String, String) {
    // BTreeMap 同时固定签名键名和键值的排序，避免发送顺序与规范请求不一致。
    let names = values.keys().copied().collect::<Vec<_>>().join(";");
    let pairs = values
        .iter()
        .map(|(key, value)| format!("{key}={}", encoded(value)))
        .collect::<Vec<_>>()
        .join("&");
    (names, pairs)
}

pub(super) fn authorization(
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
pub(crate) struct StorageRequestError {
    message: String,
    pub(super) object_missing: bool,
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

pub(super) fn missing_response(body: &[u8], object_request: bool) -> StorageRequestError {
    let code = std::str::from_utf8(body)
        .ok()
        .and_then(|xml| quick_xml::de::from_str::<StorageErrorBody>(xml).ok());
    // 只有明确的 NoSuchKey 才表示对象缺失，不能把桶不存在误判为可忽略的同步空缺。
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

pub(super) async fn send(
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

pub(super) async fn collect(mut response: Response, limit: usize) -> Result<Vec<u8>, String> {
    if response
        .content_length()
        .is_some_and(|value| value > limit as u64)
    {
        return Err("云端对象超过可读取大小".into());
    }
    // Content-Length 可能缺失或不可信，流式读取时仍逐块检查实际累计长度。
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if body.len() + chunk.len() > limit {
            return Err("云端对象超过可读取大小".into());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}
