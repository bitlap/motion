// Developer ID 与公证凭据仅在版本发布的临时 runner 中加载，不写入公开配置。
import { spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, randomUUID } from 'node:crypto'
import { appendFileSync, chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { sharedAppGroup } from './macos-app-group.mjs'

if (process.platform !== 'darwin' || process.env.GITHUB_ACTIONS !== 'true' || !process.env.RUNNER_TEMP || !process.env.GITHUB_ENV) {
  throw new Error('macOS 分发签名仅支持 GitHub macOS runner。')
}
const directory = join(process.env.RUNNER_TEMP, 'motion-macos-signing')
const keychain = join(directory, 'release.keychain-db')
const native = resolve('native/.signing')
function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: 'pipe' })
  // 工具输出可能包含账号或团队信息，出错时不回显参数和完整响应。
  if (result.error || result.status !== 0) throw new Error(`${command} 操作失败，请检查 macOS 发布签名配置。`)
  return result.stdout
}
const [action] = process.argv.slice(2)
if (action === 'cleanup') {
  try {
    const original = JSON.parse(readFileSync(join(directory, 'keychains.json'), 'utf8'))
    run('security', ['list-keychains', '-d', 'user', '-s', ...original])
  } catch { /* 配置尚未完成时仍清理已创建的临时钥匙串。 */ }
  spawnSync('security', ['delete-keychain', keychain], { stdio: 'ignore' })
  rmSync(directory, { recursive: true, force: true })
  for (const file of ['Motion.provisionprofile', 'Entitlements.release.plist', 'tauri.release.json']) rmSync(join(native, file), { force: true })
  process.exit(0)
}
if (action !== 'setup') throw new Error('支持 setup 和 cleanup。')
if (process.env.GITHUB_EVENT_NAME !== 'push' || process.env.GITHUB_REF_TYPE !== 'tag' ||
  !/^v\d+\.\d+\.\d+$/.test(process.env.RELEASE_TAG ?? '') || process.env.GITHUB_REF_NAME !== process.env.RELEASE_TAG) {
  throw new Error('正式签名与公证仅允许统一版本标签推送。')
}
for (const name of ['MACOS_DEVELOPER_ID_CERTIFICATE_BASE64', 'MACOS_CERTIFICATE_PASSWORD', 'MACOS_PROVISIONING_PROFILE_BASE64', 'ASC_KEY_ID', 'ASC_ISSUER_ID', 'ASC_PRIVATE_KEY']) {
  if (!process.env[name]) throw new Error(`缺少发布 Secret：${name}`)
}
if (!/^[A-Z0-9]+$/.test(process.env.ASC_KEY_ID) || !/^[a-f0-9-]{36}$/i.test(process.env.ASC_ISSUER_ID)) throw new Error('公证 API 密钥标识格式无效。')
const apiKey = createPrivateKey(process.env.ASC_PRIVATE_KEY)
if (apiKey.asymmetricKeyType !== 'ec' || apiKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('公证需要团队 ES256 API 密钥。')
mkdirSync(directory, { recursive: true, mode: 0o700 })
chmodSync(directory, 0o700)
mkdirSync(native, { recursive: true, mode: 0o700 })
const originals = [...run('security', ['list-keychains', '-d', 'user']).matchAll(/"([^"]+)"/g)].map(match => match[1])
if (!originals.length) throw new Error('无法保存原钥匙串搜索列表。')
writeFileSync(join(directory, 'keychains.json'), JSON.stringify(originals), { mode: 0o600 })
const certificate = join(directory, 'developer-id.p12')
const profile = join(native, 'Motion.provisionprofile')
const decoded = join(directory, 'profile.plist')
writeFileSync(certificate, Buffer.from(process.env.MACOS_DEVELOPER_ID_CERTIFICATE_BASE64, 'base64'), { mode: 0o600 })
writeFileSync(profile, Buffer.from(process.env.MACOS_PROVISIONING_PROFILE_BASE64, 'base64'), { mode: 0o600 })
writeFileSync(decoded, run('security', ['cms', '-D', '-i', profile]), { mode: 0o600 })
const details = JSON.parse(run('python3', ['-c', `import json,plistlib,sys,base64
p=plistlib.load(open(sys.argv[1],'rb'))
print(json.dumps({'team':p.get('TeamIdentifier',[None])[0],'expires':p['ExpirationDate'].isoformat()+'Z','allDevices':p.get('ProvisionsAllDevices'),'devices':p.get('ProvisionedDevices'),'entitlements':p['Entitlements'],'certificates':[base64.b64encode(c).decode() for c in p.get('DeveloperCertificates',[])]}))`, decoded]))
const bundle = JSON.parse(readFileSync('native/tauri.conf.json', 'utf8')).identifier
const team = details.team
const allowed = details.entitlements
const container = `iCloud.${bundle}`
const services = [allowed['com.apple.developer.icloud-services']].flat()
if (!/^[A-Z0-9]{10}$/.test(team ?? '') || !Number.isFinite(Date.parse(details.expires)) || Date.parse(details.expires) <= Date.now() || !details.allDevices || details.devices ||
  allowed['com.apple.application-identifier'] !== `${team}.${bundle}` || (allowed['get-task-allow'] || allowed['com.apple.security.get-task-allow']) ||
  (!services.includes('*') && !services.includes('CloudDocuments')) ||
  !allowed['com.apple.developer.icloud-container-identifiers']?.includes(container) ||
  !allowed['com.apple.developer.ubiquity-container-identifiers']?.includes(container) ||
  ![allowed['com.apple.developer.icloud-container-environment']].flat().includes('Production')) {
  throw new Error('需要未过期、匹配应用及 iCloud 容器的 Developer ID 分发描述文件。')
}
const password = randomUUID()
run('security', ['create-keychain', '-p', password, keychain])
run('security', ['set-keychain-settings', '-lut', '21600', keychain])
run('security', ['unlock-keychain', '-p', password, keychain])
run('security', ['import', certificate, '-P', process.env.MACOS_CERTIFICATE_PASSWORD, '-T', '/usr/bin/codesign', '-t', 'cert', '-f', 'pkcs12', '-k', keychain])
run('security', ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-k', password, keychain])
run('security', ['list-keychains', '-d', 'user', '-s', keychain, ...originals])
const identities = [...run('security', ['find-identity', '-v', '-p', 'codesigning', keychain]).matchAll(/\b([A-F0-9]{40}) "(Developer ID Application:[^"]+)"/g)]
const permitted = new Set(details.certificates.map(value => createHash('sha1').update(Buffer.from(value, 'base64')).digest('hex').toUpperCase()))
if (identities.length !== 1 || !permitted.has(identities[0][1])) throw new Error('Developer ID 私钥与分发描述文件中的证书不匹配。')
const identity = identities[0][2]
for (const value of [team, identity, process.env.ASC_KEY_ID, process.env.ASC_ISSUER_ID]) console.log(`::add-mask::${value}`)
const entitlements = {
  'com.apple.application-identifier': `${team}.${bundle}`,
  'com.apple.developer.team-identifier': team,
  'com.apple.security.application-groups': [sharedAppGroup(team, bundle)],
  'com.apple.developer.icloud-services': ['CloudDocuments'],
  'com.apple.developer.icloud-container-identifiers': [container],
  'com.apple.developer.ubiquity-container-identifiers': [container],
  'com.apple.developer.icloud-container-environment': 'Production',
}
const entitlementsFile = join(native, 'Entitlements.release.plist')
writeFileSync(entitlementsFile, JSON.stringify(entitlements), { mode: 0o600 })
run('plutil', ['-convert', 'xml1', entitlementsFile])
const config = join(native, 'tauri.release.json')
writeFileSync(config, JSON.stringify({ bundle: { macOS: {
  signingIdentity: identity, hardenedRuntime: true, entitlements: '.signing/Entitlements.release.plist',
  infoPlist: 'Info.icloud.plist', files: { 'embedded.provisionprofile': '.signing/Motion.provisionprofile' },
} } }), { mode: 0o600 })
const keyPath = join(directory, 'AuthKey.p8')
writeFileSync(keyPath, process.env.ASC_PRIVATE_KEY, { mode: 0o600 })
// 仅作只读认证检查，构建及公证由 Tauri 在同一份发布归档上完成。
run('xcrun', ['notarytool', 'history', '--key', keyPath, '--key-id', process.env.ASC_KEY_ID, '--issuer', process.env.ASC_ISSUER_ID, '--output-format', 'json'])
appendFileSync(process.env.GITHUB_ENV, `APPLE_SIGNING_IDENTITY=${identity}\nAPPLE_API_KEY=${process.env.ASC_KEY_ID}\nAPPLE_API_ISSUER=${process.env.ASC_ISSUER_ID}\nAPPLE_API_KEY_PATH=${keyPath}\nMOTION_MACOS_RELEASE_CONFIG=${config}\n`)
console.log('Developer ID、iCloud 权限及 Apple 公证认证已就绪。')
