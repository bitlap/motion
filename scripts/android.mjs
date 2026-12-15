import { spawnSync } from 'node:child_process'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { configureApkPackaging } from './android-packaging.mjs'
import { resolve, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const native = resolve(root, 'native')
const [action, ...args] = process.argv.slice(2)
if (!['init', 'dev', 'build'].includes(action)) throw new Error('Expected init, dev or build')
const env = { ...process.env, TAURI_APP_PATH: native, TAURI_FRONTEND_PATH: root, TAURI_ENV_PLATFORM: 'android' }
// Gradle 要回调 Tauri CLI。避免它把 npm 的 android:init 脚本当成 CLI 再次执行。
delete env.npm_lifecycle_event
delete env.npm_execpath
delete env.npm_config_user_agent
env.ANDROID_HOME ||= env.ANDROID_SDK_ROOT
env.NDK_HOME ||= env.ANDROID_NDK_HOME || env.ANDROID_NDK_ROOT
if (env.NDK_HOME) {
  env.ANDROID_NDK_ROOT = env.ANDROID_NDK_HOME = env.NDK_HOME
  const host = process.platform === 'win32' ? 'windows' : process.platform
  env.PATH = resolve(env.NDK_HOME, 'toolchains/llvm/prebuilt', host + '-x86_64/bin') + delimiter + env.PATH
}
function tauri(...parameters) {
  const cli = resolve(root, 'node_modules/@tauri-apps/cli/tauri.js')
  const result = spawnSync(process.execPath, [cli, ...parameters], { cwd: root, env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
function preparePackaging() {
  const path = resolve(native, 'gen/android/app/build.gradle.kts')
  const source = readFileSync(path, 'utf8')
  const updated = configureApkPackaging(source)
  if (updated !== source) writeFileSync(path, updated)
}
if (action === 'build' && !args.includes('--debug') && !args.includes('-d')) {
  // 仅覆盖 Android 发布构建，桌面和 iOS 沿用各自的 Cargo 配置。
  env.CARGO_PROFILE_RELEASE_STRIP = 'symbols'
  env.CARGO_PROFILE_RELEASE_OPT_LEVEL = 's'
  env.CARGO_PROFILE_RELEASE_LTO = 'thin'
  env.CARGO_PROFILE_RELEASE_CODEGEN_UNITS = '1'
  preparePackaging()
}
tauri('android', action, ...(action === 'init' ? ['--ci', '--skip-targets-install'] : []), ...args)
if (action === 'init') {
  preparePackaging()
  const main = resolve(native, 'gen/android/app/src/main')
  // 资料库和同步凭据留在应用私有目录，避免系统自动备份到个人云盘。
  const manifest = resolve(main, 'AndroidManifest.xml')
  const xml = readFileSync(manifest, 'utf8').replace(/\s+android:allowBackup="[^"]*"/g, '')
  if (!xml.includes('<application')) throw new Error('Missing Android application')
  writeFileSync(manifest, xml.replace('<application', '<application\n        android:allowBackup="false"'))
  const icons = resolve(native, 'gen/android-icons')
  tauri('icon', 'logo.png', '--output', icons)
  cpSync(resolve(icons, 'android'), resolve(main, 'res'), { recursive: true })
}
