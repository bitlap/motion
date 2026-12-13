import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertStoreTag, storeEntitlements } from './macos-store-config.mjs'

const team = 'TESTTEAM00'
const bundle = 'org.example.test'
const fixture = () => ({ team: [team], platform: ['OSX'], expires: '2030-01-01T00:00:00Z', entitlements: {
  'com.apple.application-identifier': `${team}.${bundle}`,
  'com.apple.developer.team-identifier': team,
  'com.apple.developer.icloud-container-environment': 'Production',
  'com.apple.developer.icloud-services': ['CloudDocuments'],
  'com.apple.developer.icloud-container-identifiers': [`iCloud.${bundle}`],
  'com.apple.developer.ubiquity-container-identifiers': [`iCloud.${bundle}`],
} })

test('仅允许真实统一版本标签触发签名和上传', () => {
  const env = { GITHUB_EVENT_NAME: 'push', RELEASE_TAG: 'v1.2.3', GITHUB_REF: 'refs/tags/v1.2.3' }
  assert.doesNotThrow(() => assertStoreTag(env))
  for (const patch of [{ GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_EVENT_NAME: 'workflow_dispatch' }, { GITHUB_REF: 'refs/heads/master' }, { RELEASE_TAG: 'v1.2.3-macos' }, { RELEASE_TAG: 'v1.2.4' }]) {
    assert.throws(() => assertStoreTag({ ...env, ...patch }))
  }
})

test('商店签名只申请所需沙盒能力，并由描述文件确定身份', () => {
  const grants = storeEntitlements(fixture(), bundle)
  assert.equal(grants['com.apple.security.app-sandbox'], true)
  assert.equal(grants['com.apple.security.files.bookmarks.app-scope'], true)
  assert.equal(grants['com.apple.security.files.user-selected.read-write'], true)
  assert.equal(grants['com.apple.security.network.client'], true)
  assert.equal(grants['com.apple.security.print'], true)
  assert.equal(grants['com.apple.developer.team-identifier'], team)
  assert.equal(grants['com.apple.security.network.server'], undefined)
  assert.equal(grants['com.apple.security.get-task-allow'], undefined)
})

test('拒绝 Developer ID、开发、过期、错平台、错应用和缺少生产 iCloud 的描述文件', () => {
  for (const patch of [{ allDevices: true }, { devices: ['test'] }, { expires: '2020-01-01' }, { expires: 'invalid' }, { platform: ['iOS'] }, { team: ['OTHERTEAM0'] }]) {
    assert.throws(() => storeEntitlements({ ...fixture(), ...patch }, bundle))
  }
  for (const [key, value] of [['get-task-allow', true], ['com.apple.security.get-task-allow', true], ['com.apple.application-identifier', `${team}.other`], ['com.apple.developer.icloud-container-environment', 'Development'], ['com.apple.developer.icloud-services', []], ['com.apple.developer.ubiquity-container-identifiers', []]]) {
    const profile = fixture(); profile.entitlements[key] = value
    assert.throws(() => storeEntitlements(profile, bundle))
  }
})

test('macOS 描述文件允许多环境授权，应用实际只签入 Production', () => {
  const profile = fixture()
  profile.entitlements['com.apple.developer.icloud-container-environment'] = ['Production', 'Development']
  profile.entitlements['com.apple.developer.icloud-services'] = '*'
  assert.equal(storeEntitlements(profile, bundle)['com.apple.developer.icloud-container-environment'], 'Production')
})
