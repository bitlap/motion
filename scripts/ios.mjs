import { spawnSync } from 'node:child_process'
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

if (process.platform !== 'darwin') throw new Error('iOS 构建需要 macOS 和完整 Xcode。')
const [action = 'build', ...args] = process.argv.slice(2)
if (!['init', 'build', 'run', 'test', 'archive'].includes(action)) throw new Error('支持的操作：init、build、run、test、archive。')
const simulator = args.includes('--simulator') || action === 'run' || action === 'test'
const debug = args.includes('--debug') || simulator
if (action === 'archive' && simulator) throw new Error('归档必须使用 iOS 真机目标。')
const noSign = simulator || args.includes('--no-sign')
const device = args.find(arg => arg.startsWith('--device='))?.slice(9)
if (action === 'test' && !device) throw new Error('UI 测试需要 --device=模拟器UDID。')
const team = process.env.APPLE_DEVELOPMENT_TEAM
if (action !== 'init' && !noSign && !/^[A-Z0-9]{10}$/.test(team ?? '')) throw new Error('真机签名需要通过 APPLE_DEVELOPMENT_TEAM 配置开发团队；可先使用 --simulator 验证。')
function run(command, parameters, env = {}) {
  const result = spawnSync(command, parameters, { stdio: 'inherit', env: { ...process.env, ...env } })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
function initialize() {
  mkdirSync('src-tauri/gen/apple', { recursive: true })
  if (!existsSync('src-tauri/ios/Assets.xcassets/AppIcon.appiconset')) {
    run('node_modules/.bin/tauri', ['icon', 'src-tauri/icons/icon.png', '--output', 'src-tauri/gen/ios-icons', '--ios-color', '#20263d'])
    run('ditto', ['src-tauri/gen/ios-icons/ios', 'src-tauri/ios/Assets.xcassets/AppIcon.appiconset'])
  }
  run('ditto', ['src-tauri/ios/Assets.xcassets', 'src-tauri/gen/apple/Assets.xcassets'])
  run('xcodegen', ['generate', '--spec', 'src-tauri/ios/project.yml', '--project', 'src-tauri/gen/apple'])
  // XcodeGen 负责系统字段，应用补充元数据只维护一份 plist。
  run('ditto', ['src-tauri/ios/Info.plist', 'src-tauri/gen/apple/Motion-Info.plist'])
  const build = process.env.MOTION_BUILD_NUMBER ?? '1'
  if (!/^\d+(\.\d+){0,2}$/.test(build)) throw new Error('MOTION_BUILD_NUMBER 必须为数字构建版本。')
  run('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleVersion ${build}`, 'src-tauri/gen/apple/Motion-Info.plist'])
  const version = JSON.parse(readFileSync('src-tauri/tauri.ios.conf.json', 'utf8')).version
  run('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleShortVersionString ${version}`, 'src-tauri/gen/apple/Motion-Info.plist'])
}
initialize()
if (action === 'init') process.exit(0)
run('npm', ['run', 'build:ios'], { TAURI_ENV_PLATFORM: 'ios' })
const parameters = ['-project', 'src-tauri/gen/apple/motion.xcodeproj', '-scheme', 'motion_iOS', '-configuration', debug ? 'Debug' : 'Release', '-sdk', simulator ? 'iphonesimulator' : 'iphoneos', '-destination', simulator ? (device ? `id=${device}` : 'generic/platform=iOS Simulator') : 'generic/platform=iOS', '-derivedDataPath', 'src-tauri/target/ios', action === 'test' ? 'test' : action === 'archive' ? 'archive' : 'build']
if (action === 'archive') parameters.push('-archivePath', resolve('src-tauri/target/ios/Motion.xcarchive'))
if (action === 'test') parameters.push('-resultBundlePath', `src-tauri/target/ios/TestResults-${Date.now()}.xcresult`, '-parallel-testing-enabled', 'NO')
if (noSign) parameters.push('CODE_SIGNING_ALLOWED=NO')
else {
  parameters.push(`DEVELOPMENT_TEAM=${team}`)
  if (process.env.MOTION_IOS_PROFILE_UUID) parameters.push('CODE_SIGN_STYLE=Manual', 'CODE_SIGN_IDENTITY=Apple Distribution', `PROVISIONING_PROFILE_SPECIFIER=${process.env.MOTION_IOS_PROFILE_UUID}`)
  else parameters.push('-allowProvisioningUpdates')
}
if (simulator) parameters.push(`ARCHS=${process.arch === 'x64' ? 'x86_64' : 'arm64'}`, 'ONLY_ACTIVE_ARCH=YES')
run('xcodebuild', parameters)
if (action === 'archive') { console.log('归档已生成：src-tauri/target/ios/Motion.xcarchive'); process.exit(0) }
const app = resolve(`src-tauri/target/ios/Build/Products/${debug ? 'Debug' : 'Release'}-${simulator ? 'iphonesimulator' : 'iphoneos'}/Motion.app`)
console.log(`应用已构建：${app}`)
if (action === 'run') {
  const target = device ?? 'booted'
  run('xcrun', ['simctl', 'install', target, app])
  run('xcrun', ['simctl', 'launch', target, 'org.bitlap.motion'])
}
