//! COS / S3 的 Tauri 命令、连接状态和同步对象操作。
mod config;
#[cfg(test)]
mod tests;
mod transport;

use super::{
    encoding::hex,
    keys::{asset_hash, blob_hash, extension_head, extension_path, head_key, space_id},
};
use config::{prepare_profile, Profiles, StorageConnections, StorageProfile, StorageProvider};
use percent_encoding::percent_decode_str;
use reqwest::{Client, Method};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, sync::Mutex, time::Duration};
use tauri::{
    ipc::{Request, Response as IpcResponse},
    State,
};
use transport::{collect, send, StorageRequestError};

const LIMIT: usize = 256 * 1024 * 1024;

pub struct StorageState {
    settings: Mutex<Profiles>,
    client: Result<Client, String>,
}

impl StorageState {
    pub fn new() -> Self {
        let client = Client::builder()
            // 签名绑定原始请求地址，禁止重定向到其他地址后继续发送授权头。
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
        // 每次操作核对目标，拒绝继续执行界面切换同步配置之前排队的旧请求。
        if profile.config.target() != target {
            return Err("云同步配置已更改，请重新操作".into());
        }
        // 返回配置快照，网络请求期间不持有配置互斥锁。
        Ok(profile.clone())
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
        Some(id) if space_id(id) || extension_path(id) => format!("{root}{id}/devices/"),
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
    // S3 的令牌是不透明游标；COS 用对象键定位，服务端省略时取当前页最后的键。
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
                (head_key(key) || extension_head(key)).then(|| key.to_owned())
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
    let head = head_key(&key) || extension_head(&key);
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
    // 内容寻址对象必须与键中的摘要一致；设备版本记录使用独立的小响应上限。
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
    let bytes = crate::shared::binary_body(request.body())?;
    let head = head_key(&key) || extension_head(&key);
    let expected = blob_hash(&key);
    if (expected.is_none() && !head) || bytes.len() > if head { 128 * 1024 } else { LIMIT } {
        return Err("同步对象无效或超过大小限制".into());
    }
    // 上传前核对内容摘要，避免向同一个内容寻址键写入不匹配的数据；设备记录另行允许更新。
    if expected.is_some_and(|id| id != hex(&Sha256::digest(&bytes))) {
        return Err("同步数据校验失败".into());
    }
    let profile = state.profile(target)?;
    let remote = sync_key(&profile.config.prefix, &key);
    let mime = if asset_hash(&key).is_some() || key.starts_with("extensions/v1/clipboard/") && !head
    {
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
        Some((mime, bytes.into_owned())),
    )
    .await?;
    Ok(())
}
