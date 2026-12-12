// iOS 与桌面共用品牌矢量图，方形不透明底色由系统裁切圆角。
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const output = 'native/gen/ios-icons'
// 每次从干净目录生成，不能依赖本机残留的资源清单。
rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })
const source = `${output}/motion.svg`
writeFileSync(source, readFileSync('frontend/public/motion.svg', 'utf8').replace(/(<rect\b[^>]*?)\s+rx="[^"]*"/, '$1'))
const result = spawnSync('node_modules/.bin/tauri', ['icon', source, '--output', output, '--ios-color', '#515cc6'], { stdio: 'inherit' })
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)
const opaque = spawnSync('swift', ['scripts/ios-icons.swift', `${output}/ios`], { stdio: 'inherit' })
if (opaque.error) throw opaque.error
if (opaque.status !== 0) process.exit(opaque.status ?? 1)
for (const image of JSON.parse(readFileSync('native/ios/Assets.xcassets/AppIcon.appiconset/Contents.json', 'utf8')).images) {
  if (readFileSync(`${output}/ios/${image.filename}`)[25] !== 2) throw new Error('iOS 图标必须使用不带 Alpha 通道的 RGB PNG。')
}
cpSync(`${output}/ios`, 'native/ios/Assets.xcassets/AppIcon.appiconset', { recursive: true })
