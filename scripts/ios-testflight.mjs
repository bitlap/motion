// 复用团队 API 密钥及同一份归档，分别导出 IPA 和上传，保持构建号一致。
import { spawnSync } from 'node:child_process'
import { createPrivateKey, sign } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

if (process.platform !== 'darwin' || !process.env.RUNNER_TEMP || process.env.GITHUB_ACTIONS !== 'true') throw new Error('TestFlight 脚本仅支持 GitHub macOS runner。')
const directory = join(process.env.RUNNER_TEMP, 'motion-appstore-connect')
const keyPath = join(directory, 'AuthKey.p8')
const options = join(directory, 'upload.plist')
const [action] = process.argv.slice(2)
function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.error || result.status !== 0) throw new Error(`${command} 操作失败，后续发布已停止。`)
}
if (action === 'cleanup') {
  rmSync(directory, { recursive: true, force: true })
} else if (action === 'setup') {
  const { ASC_KEY_ID: id, ASC_ISSUER_ID: issuer, ASC_PRIVATE_KEY: pem } = process.env
  if (!/^[A-Z0-9]+$/.test(id ?? '') || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(issuer ?? '') || !pem) throw new Error('请配置 ASC_KEY_ID、ASC_ISSUER_ID 和 ASC_PRIVATE_KEY Secrets。')
  const key = createPrivateKey(pem)
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('需要有效的 App Store Connect ES256 私钥。')
  for (const value of [id, issuer]) console.log(`::add-mask::${value}`)
  // 归档前检查认证和应用记录，避免完整编译后才发现上传目标尚未创建。
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const payload = `${encode({ alg: 'ES256', kid: id, typ: 'JWT' })}.${encode({ iss: issuer, iat: now, exp: now + 300, aud: 'appstoreconnect-v1' })}`
  const jwt = `${payload}.${sign('sha256', Buffer.from(payload), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
  const bundle = JSON.parse(readFileSync('native/tauri.conf.json', 'utf8')).identifier
  const url = new URL('https://api.appstoreconnect.apple.com/v1/apps')
  url.searchParams.set('filter[bundleId]', bundle)
  const response = await fetch(url, { headers: { Authorization: `Bearer ${jwt}` }, redirect: 'error', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`App Store Connect 认证或权限检查失败（HTTP ${response.status}）。`)
  const apps = await response.json()
  if (!apps.data?.some(app => app.attributes?.bundleId === bundle)) throw new Error('请先在 App Store Connect 创建与 Motion Bundle ID 对应的应用记录。')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  chmodSync(directory, 0o700)
  writeFileSync(keyPath, pem, { mode: 0o600 })
  // 沿用已校验的手动签名配置，只改变分发目的地，不重新编号或自动送审。
  run('python3', ['-c', 'import plistlib,sys; d=plistlib.load(open(sys.argv[1],"rb")); d["destination"]="upload"; open(sys.argv[2],"wb").write(plistlib.dumps(d))', join(process.env.RUNNER_TEMP, 'motion-ios-export.plist'), options])
  chmodSync(options, 0o600)
  console.log('TestFlight 临时认证配置完成。')
} else if (action === 'upload') {
  // 只允许实际推送 iOS 发布标签的任务上传，手动运行和 PR 即使误调用也会失败。
  if (process.env.GITHUB_EVENT_NAME !== 'push' || !/^refs\/tags\/ios-v\d+\.\d+\.\d+$/.test(process.env.GITHUB_REF ?? '')) throw new Error('TestFlight 上传仅允许 ios-vX.Y.Z 标签推送。')
  for (const name of ['ASC_KEY_ID', 'ASC_ISSUER_ID']) {
    if (!process.env[name]) throw new Error(`缺少 GitHub Secret：${name}`)
  }
  run('xcodebuild', ['-exportArchive', '-archivePath', 'native/target/ios/Motion.xcarchive', '-exportOptionsPlist', options, '-exportPath', join(directory, 'upload'), '-allowProvisioningUpdates', '-authenticationKeyPath', keyPath, '-authenticationKeyID', process.env.ASC_KEY_ID, '-authenticationKeyIssuerID', process.env.ASC_ISSUER_ID])
  console.log('构建已交给 App Store Connect；TestFlight 可用状态以 Apple 处理结果为准。')
} else {
  throw new Error('支持 setup、upload 和 cleanup。')
}
