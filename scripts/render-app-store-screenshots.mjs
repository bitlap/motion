// 参考 iAssets 的真实界面 + 价值标题版式；README 和 ASC 共用输出 PNG。
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dependencyRoot = process.argv[2] ? path.resolve(process.argv[2]) : root
const { chromium } = createRequire(path.join(dependencyRoot, 'package.json'))('playwright')
const copy = JSON.parse(await fs.readFile(path.join(root, 'scripts/app-store/screenshots.json'), 'utf8'))
const template = await fs.readFile(path.join(root, 'scripts/app-store/screenshot.html'), 'utf8')
const icon = `data:image/png;base64,${(await fs.readFile(path.join(root, 'logo.png'))).toString('base64')}`
const output = path.join(root, 'docs/images/app-store')
const manifest = { reference: 'iAssets/scripts/app_store/screenshot.html', content: '真实截图配价值说明；原图不重绘、不裁切。各语言使用对应的界面与演示资料。', files: [] }
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
try {
  for (const [platform, spec] of Object.entries(copy.platforms)) {
    for (const [language, scenes] of Object.entries(copy.languages)) {
      const directory = path.posix.join(path.posix.dirname(spec.source), language === 'zh-Hans' ? '' : language)
      const original = JSON.parse(await fs.readFile(path.join(root, directory, 'manifest.json'), 'utf8'))
      const origin = spec.origin.replace('{date}', original.capturedOn)
      for (const [index, scene] of copy.scenes.entries()) {
        const source = path.posix.join(directory, path.posix.basename(spec.source).replace('{scene}', scene))
        const bytes = await fs.readFile(path.join(root, source))
        const data = `data:image/${source.endsWith('.png') ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}`
        const page = await browser.newPage({ viewport: { width: spec.width, height: spec.height }, deviceScaleFactor: 1 })
        await page.setContent(template)
        await page.evaluate(({ platform, language, text, icon, data, index }) => {
          document.documentElement.lang = language
          document.querySelector('main').classList.toggle('mac', platform === 'macos')
          document.querySelector('#icon').src = icon
          document.querySelector('.screen').src = data
          document.querySelector('.index').textContent = `${platform === 'ios' ? 'iPhone' : 'Mac'} · 0${index + 1} / 03`
          document.querySelector('h1').replaceChildren(...text.title.map(line => Object.assign(document.createElement('span'), { textContent: line })))
          document.querySelector('.caption').textContent = text.caption
        }, { platform, language, text: scenes[scene], icon, data, index })
        await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(img => img.decode())) })
        const bounds = await page.evaluate(() => Object.fromEntries(['h1', '.caption', '.screen'].map(selector => {
          const el = document.querySelector(selector), r = el.getBoundingClientRect()
          return [selector, { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, scrollWidth: el.scrollWidth }]
        })))
        for (const [name, b] of Object.entries(bounds)) {
          if (b.x < 0 || b.right > spec.width + 1 || b.bottom > spec.height + 1 || b.scrollWidth > b.width + 1) throw new Error(`${platform}/${language}/${scene}: ${name} 越界`)
        }
        if (bounds['.caption'].bottom + 12 > bounds['.screen'].y) throw new Error(`${platform}/${language}/${scene}: 文案遮挡截图`)
        const file = `${platform}/${language}/${String(index + 1).padStart(2, '0')}-${scene}.png`
        await fs.mkdir(path.dirname(path.join(output, file)), { recursive: true })
        await page.screenshot({ path: path.join(output, file), omitBackground: false })
        manifest.files.push({ file, platform, language, scene, width: spec.width, height: spec.height, source, origin, ...scenes[scene], bounds })
        await page.close()
      }
    }
  }
} finally { await browser.close() }
await fs.writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log(`生成并检查 ${manifest.files.length} 张展示图：${output}`)
