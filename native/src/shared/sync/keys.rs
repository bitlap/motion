//! 同步对象命名空间与内容哈希标识校验，供所有服务商共用。
#[test]
fn extension_objects_stay_outside_space_protocol() {
    let head = "extensions/v1/clipboard/devices/mac.json";
    assert!(extension_head(head) && !head_key(head));
    assert!(head_key("extensions/devices/mac.json"));
    assert!(!extension_head("extensions/v1/other/devices/mac.json"));
    assert!(!extension_head("extensions/v1/calendar/devices/../a.json"));
    let id = "a".repeat(64);
    assert_eq!(
        blob_hash(&format!("extensions/v1/clipboard/assets/{id}")),
        Some(id.as_str())
    );
    assert!(blob_hash(&format!("extensions/v1/calendar/assets/{id}")).is_none());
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

pub(super) fn space_id(value: &str) -> bool {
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

pub(crate) fn extension_path(path: &str) -> bool {
    matches!(path, "extensions/v1/calendar" | "extensions/v1/clipboard")
}

pub(crate) fn extension_head(key: &str) -> bool {
    key.split_once("/devices/").is_some_and(|(path, name)| {
        extension_path(path) && name.strip_suffix(".json").is_some_and(word)
    })
}

pub(crate) fn blob_hash(key: &str) -> Option<&str> {
    if let Some((prefix, id)) = key.rsplit_once('/') {
        if matches!(
            prefix,
            "extensions/v1/calendar/settings"
                | "extensions/v1/clipboard/items"
                | "extensions/v1/clipboard/assets"
        ) {
            return hash(id).then_some(id);
        }
    }
    asset_hash(key).or_else(|| {
        space_path(key)?
            .strip_prefix("workspaces/")
            .filter(|id| hash(id))
    })
}

pub(super) fn asset_hash(key: &str) -> Option<&str> {
    key.strip_prefix("assets/")
        .or_else(|| space_path(key)?.strip_prefix("assets/"))
        .filter(|id| hash(id))
}
