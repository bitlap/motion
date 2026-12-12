import { readFileSync } from 'node:fs'

const [platform] = process.argv.slice(2)
// Git 在 Windows 上可能检出 CRLF；先规范换行，再解析版本。
const text = path => readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
const json = path => JSON.parse(text(path))
if (!['ios', 'desktop'].includes(platform)) throw new Error('请指定 desktop 或 ios。')
const version = json('package.json').version
const expected = `v${version}`
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('发布版本必须为 X.Y.Z。')
{
  const lock = json('package-lock.json')
  const cargo = text('native/Cargo.toml').match(/^version = "([^"]+)"/m)?.[1]
  const cargoLock = text('native/Cargo.lock').match(/\[\[package\]\]\nname = "motion"\nversion = "([^"]+)"/)?.[1]
  if ([lock.version, lock.packages[''].version, cargo, cargoLock, json('native/tauri.conf.json').version, json('native/tauri.ios.conf.json').version].some(value => value !== version)) {
    throw new Error('所有平台的 package、lock、Cargo 和 Tauri 版本必须一致。')
  }
}
if (process.env.RELEASE_TAG && process.env.RELEASE_TAG !== expected) throw new Error(`发布标签应为 ${expected}。`)
console.log(`${platform} 发布版本检查通过：${expected}`)
