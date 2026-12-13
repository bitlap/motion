import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertStoreBundlePermissions, assertStoreTag, storeEntitlements } from './macos-store-config.mjs'
import { sharedAppGroup } from './macos-app-group.mjs'

test('安装后普通用户必须可读取描述文件、进入目录并执行主程序', { skip: process.platform === 'win32' }, t => {
  const root = mkdtempSync(join(tmpdir(), 'motion-store-permissions-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  chmodSync(root, 0o755)
  const contents = join(root, 'Contents'); mkdirSync(contents, { mode: 0o755 })
  const profile = join(contents, 'embedded.provisionprofile'); writeFileSync(profile, 'public profile', { mode: 0o600 })
  assert.throws(() => assertStoreBundlePermissions(root), /embedded.provisionprofile/)
  chmodSync(profile, 0o644)
  const executable = join(contents, 'motion'); writeFileSync(executable, 'executable', { mode: 0o700 })
  assert.throws(() => assertStoreBundlePermissions(root), /motion/)
  chmodSync(executable, 0o755)
  chmodSync(contents, 0o700)
  assert.throws(() => assertStoreBundlePermissions(root), /Contents/)
  chmodSync(contents, 0o755)
  symlinkSync('motion', join(contents, 'current'))
  assert.doesNotThrow(() => assertStoreBundlePermissions(root))
})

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
  assert.deepEqual(grants['com.apple.security.application-groups'], [sharedAppGroup(team, bundle)])
  assert.equal(grants['com.apple.security.network.server'], undefined)
  assert.equal(grants['com.apple.security.get-task-allow'], undefined)
})

test('DMG 和商店版使用同一团队派生的 App Group，不接受错格式标识', () => {
  assert.equal(sharedAppGroup(team, bundle), `${team}.${bundle}.library`)
  for (const value of ['', 'bad-team', 'team123456']) assert.throws(() => sharedAppGroup(value, bundle))
  assert.throws(() => sharedAppGroup(team, '../folder'))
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
