#!/usr/bin/env bash
set -euo pipefail

# 使用校验过的官方二进制，避免 Intel runner 从源码安装 Homebrew 工具链。
: "${RUNNER_TEMP:?此脚本仅用于 GitHub runner}"
: "${GITHUB_PATH:?缺少 GitHub PATH 文件}"
# 使用发布所需的 SDK，并在编译前失败，避免归档后才被 Apple 拒绝。
xcodebuild -version
ios_sdk_version="$(xcrun --sdk iphoneos --show-sdk-version)"
if (( ${ios_sdk_version%%.*} < 26 )); then
  printf 'iOS 发布需要 26 或更高版本 SDK，当前为 %s。\n' "$ios_sdk_version" >&2
  exit 1
fi
archive="$RUNNER_TEMP/motion-xcodegen.zip"
curl --fail --silent --show-error --location --retry 3 \
  https://github.com/yonaskolb/XcodeGen/releases/download/2.49.1/xcodegen.zip \
  --output "$archive"
printf '%s  %s\n' 85a9fc411a8d0c1679093b9cd56f6cc4d6b360758eb8a0819cc730e10730f63b "$archive" | shasum -a 256 -c -
unzip -q "$archive" -d "$RUNNER_TEMP/motion-xcodegen"
printf '%s\n' "$RUNNER_TEMP/motion-xcodegen/xcodegen/bin" >> "$GITHUB_PATH"
