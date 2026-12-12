// 仅供 GitHub 托管的临时 macOS runner 使用，不读取本机开发者账户。
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

if (process.platform !== 'darwin' || !process.env.RUNNER_TEMP || !process.env.GITHUB_ENV) throw new Error('签名配置仅支持 GitHub macOS runner。')
const temporary = process.env.RUNNER_TEMP
const keychain = join(temporary, 'motion-ios.keychain-db')
const profileDirectory = join(homedir(), 'Library/MobileDevice/Provisioning Profiles')
function run(command, args, quiet = false) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: quiet ? 'pipe' : 'inherit' })
  // 签名工具的错误可能包含个人身份信息，失败时只报告操作名称。
  if (result.error || result.status !== 0) throw new Error(`${command} 操作失败。请检查 CI 签名配置。`)
  return result.stdout
}
const [action = 'setup'] = process.argv.slice(2)
if (action === 'cleanup') {
  spawnSync('security', ['delete-keychain', keychain], { stdio: 'ignore' })
  if (/^[A-F0-9-]+$/i.test(process.env.MOTION_IOS_PROFILE_UUID ?? '')) rmSync(join(profileDirectory, process.env.MOTION_IOS_PROFILE_UUID + '.mobileprovision'), { force: true })
  for (const file of ['motion-ios.p12', 'motion-ios.mobileprovision', 'motion-ios-profile.plist', 'motion-ios-export.plist']) rmSync(join(temporary, file), { force: true })
  process.exit(0)
}
if (action !== 'setup') throw new Error('支持 setup 和 cleanup。')
for (const name of ['IOS_DISTRIBUTION_CERTIFICATE_BASE64', 'IOS_CERTIFICATE_PASSWORD', 'IOS_PROVISIONING_PROFILE_BASE64']) {
  if (!process.env[name]) throw new Error(`缺少 GitHub Secret：${name}`)
}
const certificate = join(temporary, 'motion-ios.p12')
const profile = join(temporary, 'motion-ios.mobileprovision')
const decoded = join(temporary, 'motion-ios-profile.plist')
writeFileSync(certificate, Buffer.from(process.env.IOS_DISTRIBUTION_CERTIFICATE_BASE64, 'base64'), { mode: 0o600 })
writeFileSync(profile, Buffer.from(process.env.IOS_PROVISIONING_PROFILE_BASE64, 'base64'), { mode: 0o600 })
writeFileSync(decoded, run('security', ['cms', '-D', '-i', profile], true), { mode: 0o600 })
const details = JSON.parse(run('python3', ['-c', 'import json,plistlib,sys; d=plistlib.load(open(sys.argv[1],"rb")); print(json.dumps({k:d.get(k) for k in ["TeamIdentifier","UUID","Entitlements","ProvisionedDevices","ProvisionsAllDevices"]}))', decoded], true))
const team = details.TeamIdentifier?.[0]
const uuid = details.UUID
const bundle = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).identifier
const entitlements = details.Entitlements ?? {}
if (!/^[A-Z0-9]{10}$/.test(team ?? '') || !/^[A-F0-9-]+$/i.test(uuid ?? '') ||
  entitlements['application-identifier'] !== `${team}.${bundle}` || details.ProvisionedDevices || details.ProvisionsAllDevices || entitlements['get-task-allow']) {
  throw new Error('需要与 Motion Bundle ID 匹配的 App Store 分发描述文件。')
}
if (!entitlements['com.apple.developer.ubiquity-container-identifiers']?.includes('iCloud.org.bitlap.motion')) throw new Error('分发描述文件缺少 Motion iCloud 容器权限。')
for (const value of [team, uuid]) console.log(`::add-mask::${value}`)
const password = randomUUID()
run('security', ['create-keychain', '-p', password, keychain], true)
run('security', ['set-keychain-settings', '-lut', '21600', keychain], true)
run('security', ['unlock-keychain', '-p', password, keychain], true)
run('security', ['import', certificate, '-P', process.env.IOS_CERTIFICATE_PASSWORD, '-A', '-t', 'cert', '-f', 'pkcs12', '-k', keychain], true)
run('security', ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-k', password, keychain], true)
run('security', ['list-keychains', '-d', 'user', '-s', keychain, join(homedir(), 'Library/Keychains/login.keychain-db')], true)
mkdirSync(profileDirectory, { recursive: true })
copyFileSync(profile, join(profileDirectory, uuid + '.mobileprovision'))
const exportOptions = join(temporary, 'motion-ios-export.plist')
writeFileSync(exportOptions, JSON.stringify({ method: 'app-store-connect', destination: 'export', signingStyle: 'manual', signingCertificate: 'Apple Distribution', teamID: team, provisioningProfiles: { [bundle]: uuid }, manageAppVersionAndBuildNumber: false, uploadSymbols: true }), { mode: 0o600 })
run('plutil', ['-convert', 'xml1', exportOptions], true)
chmodSync(exportOptions, 0o600)
appendFileSync(process.env.GITHUB_ENV, `APPLE_DEVELOPMENT_TEAM=${team}\nMOTION_IOS_PROFILE_UUID=${uuid}\n`)
console.log('临时钥匙串和分发描述文件配置完成。')
