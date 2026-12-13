// 纯校验函数可在无 Apple 凭据的 PR CI 中运行，拒绝误用开发或 Developer ID 描述文件。
export function assertStoreTag(env) {
  if (env.GITHUB_EVENT_NAME !== 'push' || !/^v\d+\.\d+\.\d+$/.test(env.RELEASE_TAG ?? '') ||
      env.GITHUB_REF !== `refs/tags/${env.RELEASE_TAG}`) throw new Error('macOS TestFlight 仅允许统一 vX.Y.Z 标签推送。')
}

export function storeEntitlements(profile, bundle, now = Date.now()) {
  const team = profile.team?.[0]
  const grants = profile.entitlements ?? {}
  const container = `iCloud.${bundle}`
  if (!/^[A-Z0-9]{10}$/.test(team ?? '') || !profile.platform?.includes('OSX') ||
      !Number.isFinite(Date.parse(profile.expires)) || Date.parse(profile.expires) <= now ||
      profile.devices || profile.allDevices || grants['get-task-allow'] || grants['com.apple.security.get-task-allow'] ||
      grants['com.apple.application-identifier'] !== `${team}.${bundle}` || grants['com.apple.developer.team-identifier'] !== team ||
      ![grants['com.apple.developer.icloud-container-environment']].flat().includes('Production') ||
      !(grants['com.apple.developer.icloud-services'] === '*' || grants['com.apple.developer.icloud-services']?.includes('CloudDocuments')) ||
      !grants['com.apple.developer.icloud-container-identifiers']?.includes(container) ||
      !grants['com.apple.developer.ubiquity-container-identifiers']?.includes(container)) {
    throw new Error('需要有效的 Motion Mac App Store Connect 描述文件和生产 iCloud 权限。')
  }
  // macOS 商店描述文件不保证带有 iOS 的 beta-reports-active，不能以该字段判断 TestFlight。
  return {
    'com.apple.application-identifier': `${team}.${bundle}`,
    'com.apple.developer.team-identifier': team,
    'com.apple.security.app-sandbox': true,
    'com.apple.security.network.client': true,
    'com.apple.security.files.user-selected.read-write': true,
    'com.apple.security.files.bookmarks.app-scope': true,
    'com.apple.security.print': true,
    'com.apple.developer.icloud-services': ['CloudDocuments'],
    'com.apple.developer.icloud-container-identifiers': [container],
    'com.apple.developer.ubiquity-container-identifiers': [container],
    'com.apple.developer.icloud-container-environment': 'Production',
  }
}
