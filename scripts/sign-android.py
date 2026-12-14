"""用固定证书签名 Motion 的 ARM64 Release 包。签名任务不运行 npm、Gradle 或应用代码。"""

import base64
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


CERT_SHA256 = "89128bff843f164fecdd19f00d5cc28fb57d7efd6fc7f1d70c254045d4251142"


def check(condition, message):
    if not condition:
        raise SystemExit(message)


def sign(source, output, tag):
    check(re.fullmatch(r"v\d+\.\d+\.\d+", tag), "Invalid release tag")
    version = tag[1:]
    major, minor, patch = map(int, version.split("."))
    check(minor < 1000 and patch < 1000, "Version exceeds Android versionCode component limit")
    version_code = major * 1000000 + minor * 1000 + patch
    tools = Path(os.environ["ANDROID_BUILD_TOOLS"])
    # 仅 apksigner 的签名子进程需要口令，其他工具无需读取签名凭据。
    password = os.environ.pop("ANDROID_KEYSTORE_PASSWORD", "")
    encoded = os.environ.pop("ANDROID_KEYSTORE_BASE64", "")
    check(password, "Missing Android signing password")
    info = subprocess.check_output([tools / "aapt", "dump", "badging", source], text=True)
    check(f"package: name='org.bitlap.motion' versionCode='{version_code}' versionName='{version}'" in info,
          "Wrong Android application ID or version")
    check("application-debuggable" not in info, "Refusing to sign a debug APK")
    check("native-code: 'arm64-v8a'" in info, "Missing ARM64 build")
    output.mkdir(parents=True, exist_ok=True)
    apk = output / f"motion-{version}-android-arm64.apk"
    check(not apk.exists(), "Signed output already exists")
    with tempfile.TemporaryDirectory() as tmp:
        if encoded:
            keystore = Path(tmp) / "release.p12"
            keystore.write_bytes(base64.b64decode(encoded, validate=True))
            keystore.chmod(0o600)
        else:
            keystore = Path(os.environ["ANDROID_KEYSTORE_PATH"])
        aligned = Path(tmp) / "aligned.apk"
        signed = Path(tmp) / "signed.apk"
        subprocess.run([tools / "zipalign", "-P", "16", "4", source, aligned], check=True)
        subprocess.run([tools / "apksigner", "sign", "--ks", keystore, "--ks-key-alias", "motion",
                        "--ks-pass", "env:ANDROID_KEYSTORE_PASSWORD", "--v4-signing-enabled", "false",
                        "--out", signed, aligned], check=True, env={**os.environ, "ANDROID_KEYSTORE_PASSWORD": password})
        subprocess.run([tools / "zipalign", "-c", "-P", "16", "4", signed], check=True)
        report = subprocess.check_output([tools / "apksigner", "verify", "--verbose", "--print-certs", signed], text=True)
        check(re.findall(r"Signer #\d+ certificate SHA-256 digest: ([a-f0-9]+)", report) == [CERT_SHA256],
              "Unexpected signing certificate")
        check(re.search(r"Verified using v2 scheme .*: true", report), "APK Signature Scheme v2 required")
        print(report)
        data = signed.read_bytes()
        apk.write_bytes(data)
        apk.with_suffix(".apk.sha256").write_text(f"{hashlib.sha256(data).hexdigest()}  {apk.name}\n")


if __name__ == "__main__":
    sign(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
