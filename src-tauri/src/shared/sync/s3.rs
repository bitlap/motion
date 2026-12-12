//! S3 地址规范化与 AWS Signature V4 签名；规范请求使用实际发送的路径和参数。
use super::encoding::{encoded, hex};
use hmac::{Hmac, Mac};
use reqwest::{Method, Url};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use time::OffsetDateTime;

pub fn endpoint(value: &str, path_style: bool) -> Result<String, String> {
    let invalid =
        || String::from("请填写有效的 S3 Endpoint，例如 https://s3.us-east-1.amazonaws.com");
    let url = Url::parse(value.trim()).map_err(|_| invalid())?;
    let host = url.host_str().ok_or_else(invalid)?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !url
            .path()
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"/-._~".contains(&byte))
        || url.as_str().len() > 1024
    {
        return Err(invalid());
    }
    if !matches!(url.scheme(), "http" | "https") {
        return Err(invalid());
    }
    let ip = host
        .trim_matches(['[', ']'])
        .parse::<std::net::IpAddr>()
        .ok();
    if !path_style && (host == "localhost" || ip.is_some()) {
        return Err("IP 地址和 localhost 需要启用路径式寻址".into());
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

pub fn request_url(
    endpoint: &str,
    bucket: &str,
    path_style: bool,
    key: Option<&str>,
    query: &str,
) -> Result<Url, String> {
    let invalid = || String::from("S3 请求地址无效");
    let mut url = Url::parse(endpoint).map_err(|_| invalid())?;
    let base = url.path().trim_end_matches('/');
    let mut parts = vec![base.to_owned()];
    if path_style {
        parts.push(bucket.to_owned());
    }
    if let Some(key) = key {
        parts.extend(key.split('/').map(encoded));
    }
    let path = parts.join("/");
    if !path_style {
        let host = url.host_str().ok_or_else(invalid)?;
        url.set_host(Some(&format!("{bucket}.{host}")))
            .map_err(|_| invalid())?;
    }
    url.set_path(if path.is_empty() { "/" } else { &path });
    url.set_query((!query.is_empty()).then_some(query));
    Ok(url)
}

pub fn headers(
    url: &Url,
    payload: &[u8],
    token: &str,
    time: OffsetDateTime,
) -> BTreeMap<&'static str, String> {
    let timestamp = format!(
        "{:04}{:02}{:02}T{:02}{:02}{:02}Z",
        time.year(),
        time.month() as u8,
        time.day(),
        time.hour(),
        time.minute(),
        time.second()
    );
    let mut headers = BTreeMap::from([
        ("host", url.authority().to_owned()),
        ("x-amz-content-sha256", hex(&Sha256::digest(payload))),
        ("x-amz-date", timestamp),
    ]);
    if !token.is_empty() {
        headers.insert("x-amz-security-token", token.to_owned());
    }
    headers
}

fn sign(key: &[u8], value: &str) -> [u8; 32] {
    let mut signer = Hmac::<Sha256>::new_from_slice(key).expect("HMAC accepts any key length");
    signer.update(value.as_bytes());
    signer.finalize().into_bytes().into()
}

pub fn authorization(
    method: &Method,
    url: &Url,
    headers: &BTreeMap<&str, String>,
    region: &str,
    access_key: &str,
    secret_key: &str,
) -> String {
    let timestamp = &headers["x-amz-date"];
    let date = &timestamp[..8];
    let scope = format!("{date}/{region}/s3/aws4_request");
    let signed_headers = headers.keys().copied().collect::<Vec<_>>().join(";");
    let header_lines = headers
        .iter()
        .map(|(name, value)| format!("{name}:{value}\n"))
        .collect::<String>();
    let request = format!(
        "{}\n{}\n{}\n{header_lines}\n{signed_headers}\n{}",
        method.as_str(),
        url.path(),
        url.query().unwrap_or(""),
        headers["x-amz-content-sha256"],
    );
    let to_sign = format!(
        "AWS4-HMAC-SHA256\n{timestamp}\n{scope}\n{}",
        hex(&Sha256::digest(request.as_bytes()))
    );
    // 按日期、地域、服务逐级派生签名密钥，再对规范请求摘要签名。
    let date_key = sign(format!("AWS4{secret_key}").as_bytes(), date);
    let region_key = sign(&date_key, region);
    let service_key = sign(&region_key, "s3");
    let signing_key = sign(&service_key, "aws4_request");
    let signature = hex(&sign(&signing_key, &to_sign));
    format!("AWS4-HMAC-SHA256 Credential={access_key}/{scope}, SignedHeaders={signed_headers}, Signature={signature}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_the_aws_s3_get_example() {
        let url = request_url(
            "https://s3.amazonaws.com",
            "examplebucket",
            false,
            Some("test.txt"),
            "",
        )
        .unwrap();
        let date = OffsetDateTime::from_unix_timestamp(1_369_353_600).unwrap();
        let mut headers = headers(&url, &[], "", date);
        headers.insert("range", "bytes=0-9".into());
        assert_eq!(
            authorization(
                &Method::GET, &url, &headers, "us-east-1", "AKIAIOSFODNN7EXAMPLE",
                "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            ),
            concat!(
                "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ",
                "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ",
                "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
            )
        );
    }

    #[test]
    fn keeps_the_proxy_path_port_and_encoded_object_key() {
        let endpoint = endpoint(" http://127.0.0.1:9000/proxy/ ", true).unwrap();
        let url = request_url(
            &endpoint,
            "motion-test",
            true,
            Some("motion/a b+%.json"),
            "continuation-token=next%2B%2F%3D&list-type=2",
        )
        .unwrap();
        assert_eq!(url.authority(), "127.0.0.1:9000");
        assert_eq!(url.as_str(),
            "http://127.0.0.1:9000/proxy/motion-test/motion/a%20b%2B%25.json?continuation-token=next%2B%2F%3D&list-type=2");
        assert!(super::endpoint("http://192.168.1.20:9000", true).is_ok());
        assert!(super::endpoint("ftp://storage.example.com", true).is_err());
        assert!(super::endpoint("http://localhost:9000", false).is_err());
        assert!(super::endpoint("https://user:pass@storage.example.com", true).is_err());
        assert!(super::endpoint("https://storage.example.com/?token=abc", true).is_err());
    }
}
