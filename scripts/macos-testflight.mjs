// App Store 沙盒与 Developer ID 分开签名，复用团队 ASC 密钥；上传受理后立即结束。
import { spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, randomUUID, sign } from 'node:crypto'
import { appendFileSync, chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { assertStoreBundlePermissions, assertStoreTag, storeEntitlements } from './macos-store-config.mjs'

if (process.platform !== 'darwin' || process.env.GITHUB_ACTIONS !== 'true' || !process.env.RUNNER_TEMP || !process.env.GITHUB_ENV) throw new Error('仅支持 GitHub macOS runner。')
const [action] = process.argv.slice(2)
const temporary = join(process.env.RUNNER_TEMP, 'motion-macos-store')
const keychain = join(temporary, 'store.keychain-db')
const native = resolve('native/.signing')
const config = join(native, 'tauri.appstore.release.json')
const pkg = resolve('native/target/macos-testflight/Motion.pkg')
const app = resolve('native/target/universal-apple-darwin/release/bundle/macos/Motion.app')
const bundle = JSON.parse(readFileSync('native/tauri.conf.json', 'utf8')).identifier
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: 'pipe', env })
  // 签名工具及上传响应会包含团队、证书或账号，日志只报告阶段。
  if (result.error || result.status !== 0) throw new Error(`${command} 操作失败，macOS TestFlight 已停止。`)
  return result.stdout
}
function plist(path) {
  return JSON.parse(run('plutil', ['-convert', 'json', '-o', '-', path]))
}
if (action === 'cleanup') {
  try { run('security', ['list-keychains', '-d', 'user', '-s', ...JSON.parse(readFileSync(join(temporary, 'keychains.json'), 'utf8'))]) }
  catch { /* 即使 setup 中途失败，仍删除临时密钥和配置。 */ }
  spawnSync('security', ['delete-keychain', keychain], { stdio: 'ignore' })
  rmSync(temporary, { recursive: true, force: true })
  for (const name of ['Motion-store.provisionprofile', 'Entitlements.appstore.plist', 'tauri.appstore.release.json']) rmSync(join(native, name), { force: true })
} else {
  assertStoreTag(process.env)
  if (action === 'setup') {
    for (const name of ['MACOS_STORE_CERTIFICATE_BASE64', 'MACOS_STORE_INSTALLER_CERTIFICATE_BASE64', 'MACOS_STORE_CERTIFICATE_PASSWORD', 'MACOS_STORE_PROVISIONING_PROFILE_BASE64', 'ASC_KEY_ID', 'ASC_ISSUER_ID', 'ASC_PRIVATE_KEY']) {
      if (!process.env[name]) throw new Error(`缺少 Secret：${name}`)
    }
    const { ASC_KEY_ID: id, ASC_ISSUER_ID: issuer, ASC_PRIVATE_KEY: pem } = process.env
    if (!/^[A-Z0-9]+$/.test(id) || !/^[a-f0-9-]{36}$/i.test(issuer)) throw new Error('ASC 密钥标识无效。')
    const key = createPrivateKey(pem)
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('需要团队 ES256 API 密钥。')
    mkdirSync(temporary, { recursive: true, mode: 0o700 }); chmodSync(temporary, 0o700)
    mkdirSync(native, { recursive: true, mode: 0o700 })
    const original = [...run('security', ['list-keychains', '-d', 'user']).matchAll(/"([^"]+)"/g)].map(match => match[1])
    if (!original.length) throw new Error('无法保存钥匙串搜索列表。')
    writeFileSync(join(temporary, 'keychains.json'), JSON.stringify(original), { mode: 0o600 })
    const profile = join(native, 'Motion-store.provisionprofile')
    writeFileSync(profile, Buffer.from(process.env.MACOS_STORE_PROVISIONING_PROFILE_BASE64, 'base64'), { mode: 0o600 })
    // 描述文件会原样嵌入应用；它不含私钥，不能继承临时密钥的仅本人可读权限。
    // 父目录仍限制访问，私钥、P12 和临时权限配置继续保持 600。
    chmodSync(profile, 0o644)
    const decoded = join(temporary, 'profile.plist')
    writeFileSync(decoded, run('security', ['cms', '-D', '-i', profile]), { mode: 0o600 })
    const details = JSON.parse(run('python3', ['-c', 'import json,plistlib,base64,sys; p=plistlib.load(open(sys.argv[1],"rb")); print(json.dumps(dict(team=p.get("TeamIdentifier"),platform=p.get("Platform"),expires=p["ExpirationDate"].isoformat()+"Z",entitlements=p.get("Entitlements"),devices=p.get("ProvisionedDevices"),allDevices=p.get("ProvisionsAllDevices"),certificates=[base64.b64encode(x).decode() for x in p.get("DeveloperCertificates",[])])))', decoded]))
    const entitlements = storeEntitlements(details, bundle)
    const team = details.team[0]
    for (const value of [team, id, issuer]) console.log(`::add-mask::${value}`)
    const password = randomUUID()
    run('security', ['create-keychain', '-p', password, keychain])
    run('security', ['set-keychain-settings', '-lut', '21600', keychain])
    run('security', ['unlock-keychain', '-p', password, keychain])
    for (const [name, secret] of [['app.p12', 'MACOS_STORE_CERTIFICATE_BASE64'], ['installer.p12', 'MACOS_STORE_INSTALLER_CERTIFICATE_BASE64']]) {
      const path = join(temporary, name)
      writeFileSync(path, Buffer.from(process.env[secret], 'base64'), { mode: 0o600 })
      run('security', ['import', path, '-P', process.env.MACOS_STORE_CERTIFICATE_PASSWORD, '-T', '/usr/bin/codesign', '-T', '/usr/bin/productbuild', '-k', keychain])
    }
    run('security', ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-k', password, keychain])
    run('security', ['list-keychains', '-d', 'user', '-s', keychain, ...original])
    const permitted = new Set(details.certificates.map(value => createHash('sha1').update(Buffer.from(value, 'base64')).digest('hex').toUpperCase()))
    const identities = [...run('security', ['find-identity', '-v', keychain]).matchAll(/\b([A-F0-9]{40}) "([^"]+)"/g)]
    const apps = identities.filter(match => /^(Apple Distribution:|3rd Party Mac Developer Application:)/.test(match[2]) && permitted.has(match[1]) && match[2].endsWith(`(${team})`))
    const installers = identities.filter(match => match[2].startsWith('3rd Party Mac Developer Installer:') && match[2].endsWith(`(${team})`))
    if (apps.length !== 1 || installers.length !== 1) throw new Error('需要与描述文件匹配的分发私钥及同团队 Mac Installer Distribution 私钥。')
    for (const value of [apps[0][2], installers[0][2]]) console.log(`::add-mask::${value}`)
    const entitlementPath = join(native, 'Entitlements.appstore.plist')
    writeFileSync(entitlementPath, JSON.stringify(entitlements), { mode: 0o600 }); run('plutil', ['-convert', 'xml1', entitlementPath])
    if (!/^[1-9]\d{0,3}\.\d{1,2}\.\d{1,2}$/.test(process.env.MOTION_BUILD_NUMBER ?? '')) throw new Error('缺少有效构建号。')
    writeFileSync(config, JSON.stringify({ bundle: { macOS: { signingIdentity: apps[0][2], entitlements: '.signing/Entitlements.appstore.plist', bundleVersion: process.env.MOTION_BUILD_NUMBER, files: { 'embedded.provisionprofile': '.signing/Motion-store.provisionprofile' } } } }), { mode: 0o600 })
    writeFileSync(join(temporary, 'installer.json'), JSON.stringify({ identity: installers[0][2], team }), { mode: 0o600 })
    writeFileSync(join(temporary, `AuthKey_${id}.p8`), pem, { mode: 0o600 })
    // 归档前验证同一应用已有原生 macOS 平台；不把 iOS 的 Mac 兼容运行误认为原生 Mac。
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
    const now = Math.floor(Date.now() / 1000)
    const payload = `${encode({ alg: 'ES256', kid: id, typ: 'JWT' })}.${encode({ iss: issuer, iat: now, exp: now + 300, aud: 'appstoreconnect-v1' })}`
    const token = `${payload}.${sign('sha256', Buffer.from(payload), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
    async function get(path) {
      const response = await fetch(`https://api.appstoreconnect.apple.com/v1/${path}`, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(30_000) })
      if (!response.ok) throw new Error(`ASC 预检失败（HTTP ${response.status}）。`)
      return response.json()
    }
    const appsResponse = await get(`apps?filter[bundleId]=${encodeURIComponent(bundle)}`)
    const record = appsResponse.data?.find(item => item.attributes?.bundleId === bundle)
    if (!record) throw new Error('App Store Connect 缺少 Motion 应用记录。')
    const versions = await get(`apps/${record.id}/appStoreVersions?filter[platform]=MAC_OS&limit=1`)
    if (!versions.data?.length) throw new Error('请先在现有应用中添加 macOS 平台。')
    appendFileSync(process.env.GITHUB_ENV, `MOTION_MACOS_STORE_CONFIG=${config}\n`)
    console.log('macOS 商店签名、沙盒与 ASC 平台预检通过。')
  } else if (action === 'package') {
    assertStoreBundlePermissions(app)
    const { identity, team } = JSON.parse(readFileSync(join(temporary, 'installer.json'), 'utf8'))
    run('codesign', ['--verify', '--deep', '--strict', app])
    const signed = join(temporary, 'signed-entitlements.plist')
    writeFileSync(signed, run('codesign', ['--display', '--entitlements', '-', '--xml', app]), { mode: 0o600 })
    const entitlements = plist(signed)
    const expected = plist(join(native, 'Entitlements.appstore.plist'))
    if (Object.entries(expected).some(([key, value]) => JSON.stringify(entitlements[key]) !== JSON.stringify(value)) || entitlements['com.apple.security.get-task-allow']) throw new Error('应用签名权限不符合商店配置。')
    const info = plist(join(app, 'Contents/Info.plist'))
    const version = process.env.RELEASE_TAG.slice(1)
    if (info.CFBundleIdentifier !== bundle || info.CFBundleShortVersionString !== version || String(info.CFBundleVersion) !== process.env.MOTION_BUILD_NUMBER || entitlements['com.apple.developer.team-identifier'] !== team) throw new Error('应用版本、团队或 Bundle ID 不匹配。')
    const architectures = run('lipo', ['-archs', join(app, 'Contents/MacOS', info.CFBundleExecutable)]).trim().split(/\s+/).sort()
    if (JSON.stringify(architectures) !== JSON.stringify(['arm64', 'x86_64'])) throw new Error('TestFlight 必须包含 Intel 和 Apple Silicon。')
    mkdirSync(resolve('native/target/macos-testflight'), { recursive: true })
    run('productbuild', ['--sign', identity, '--keychain', keychain, '--component', app, '/Applications', pkg])
    run('pkgutil', ['--check-signature', pkg])
    console.log('Universal 商店应用与安装包签名验证通过。')
  } else if (action === 'upload') {
    run('xcrun', ['altool', '--upload-package', pkg, '--api-key', process.env.ASC_KEY_ID, '--api-issuer', process.env.ASC_ISSUER_ID, '--output-format', 'json'], { ...process.env, API_PRIVATE_KEYS_DIR: temporary })
    console.log('macOS 安装包已上传；不等待 Apple 处理或 TestFlight 可用状态。')
  } else throw new Error('支持 setup、package、upload 和 cleanup。')
}
