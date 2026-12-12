use super::config::StorageConfig;
use super::transport::{authorization, canonical_pairs, missing_response};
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
    assert!(!missing_response(b"<Error><Code>NoSuchBucket</Code></Error>", true).object_missing);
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
