//! 服务商配置、账户连接状态与凭据校验；不依赖 Tauri IPC。
use crate::shared::sync::s3;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Default, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum StorageProvider {
    #[default]
    Cos,
    S3,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StorageConfig {
    #[serde(default)]
    pub(super) provider: StorageProvider,
    #[serde(default)]
    pub(super) endpoint: String,
    #[serde(default)]
    pub(super) path_style: bool,
    pub(super) bucket: String,
    pub(super) region: String,
    pub(super) prefix: String,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StorageProfile {
    #[serde(flatten)]
    pub(super) config: StorageConfig,
    pub(super) secret_id: String,
    pub(super) secret_key: String,
    pub(super) token: String,
}

#[derive(Default)]
pub(super) struct Profiles {
    pub(super) active: Option<StorageProvider>,
    pub(super) profiles: BTreeMap<StorageProvider, StorageProfile>,
}

#[derive(Serialize)]
pub(crate) struct StorageConnections {
    pub(super) active: Option<StorageProvider>,
    pub(super) cos: Option<StorageConfig>,
    pub(super) s3: Option<StorageConfig>,
}

impl Profiles {
    pub(super) fn connections(&self) -> StorageConnections {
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

impl StorageConfig {
    pub(super) fn cos_host(&self) -> String {
        format!("{}.cos.{}.myqcloud.com", self.bucket, self.region)
    }

    pub(super) fn target(&self) -> String {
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

    pub(super) fn same_credential_destination(&self, saved: &Self) -> bool {
        self.provider == saved.provider
            && (self.provider == StorageProvider::Cos
                || (self.endpoint == saved.endpoint
                    && self.path_style == saved.path_style
                    && (self.path_style || self.bucket == saved.bucket)))
    }

    pub(super) fn listing_query(
        &self,
        prefix: String,
        max_keys: &str,
    ) -> BTreeMap<&'static str, String> {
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
    pub(super) fn validate(&self) -> Result<(), String> {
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

pub(super) fn prepare_profile(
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
