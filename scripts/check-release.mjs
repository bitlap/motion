import { readFileSync } from 'node:fs'

const [platform] = process.argv.slice(2)
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const ios = platform === 'ios'
if (!ios && platform !== 'desktop') throw new Error('请指定 desktop 或 ios。')
const version = json(ios ? 'src-tauri/tauri.ios.conf.json' : 'package.json').version
const expected = `${ios ? 'ios-v' : 'v'}${version}`
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('发布版本必须为 X.Y.Z。')
if (!ios) {
  const lock = json('package-lock.json')
  const cargo = readFileSync('src-tauri/Cargo.toml', 'utf8').match(/^version = "([^"]+)"/m)?.[1]
  const cargoLock = readFileSync('src-tauri/Cargo.lock', 'utf8').match(/\[\[package\]\]\nname = "motion"\nversion = "([^"]+)"/)?.[1]
  if ([lock.version, lock.packages[''].version, cargo, cargoLock, json('src-tauri/tauri.conf.json').version].some(value => value !== version)) {
    throw new Error('桌面 package、lock、Cargo 和 Tauri 版本必须一致。')
  }
}
if (process.env.RELEASE_TAG && process.env.RELEASE_TAG !== expected) throw new Error(`发布标签应为 ${expected}。`)
console.log(`${platform} 发布版本检查通过：${expected}`)
