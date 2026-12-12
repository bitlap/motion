import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Xcode 和 Homebrew 可能同时提供 rustc；始终使用安装目标所对应的 Rust 工具链。
function compiler(tool) {
  const result = spawnSync('rustup', ['which', '--toolchain', 'stable', tool], { encoding: 'utf8' })
  if (result.error || result.status !== 0) throw new Error(`无法找到稳定版 ${tool}，请先安装 Rust stable。`)
  return result.stdout.trim()
}
const rustEnvironment = { ...process.env, RUSTC: compiler('rustc'), RUSTDOC: compiler('rustdoc'), TAURI_ENV_PLATFORM: 'ios' }
const simulator = process.env.PLATFORM_NAME === 'iphonesimulator'
const profile = process.env.CONFIGURATION === 'Release' ? 'release' : 'debug'
const architectures = (process.env.ARCHS || (simulator && process.arch === 'x64' ? 'x86_64' : 'arm64')).trim().split(/\s+/)
for (const arch of architectures) {
  const target = simulator ? (arch === 'x86_64' ? 'x86_64-apple-ios' : 'aarch64-apple-ios-sim') : 'aarch64-apple-ios'
  const args = ['run', 'stable', 'cargo', 'build', '--locked', '--lib', '--manifest-path', 'src-tauri/Cargo.toml', '--target', target, '--features', 'tauri/custom-protocol']
  if (profile === 'release') args.push('--release')
  const result = spawnSync('rustup', args, { stdio: 'inherit', env: rustEnvironment })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
  const directory = join(process.env.SRCROOT, 'Externals', arch, process.env.CONFIGURATION)
  mkdirSync(directory, { recursive: true })
  copyFileSync(join('src-tauri', 'target', target, profile, 'libmotion_lib.a'), join(directory, 'libapp.a'))
}
