import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'esbuild'

export const chrome = [
  process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
].find(path => path && existsSync(path))

// Chrome 的虚拟时间可能在 IndexedDB 完成前耗尽。仅替换附件库的读写，保留文件分片和校验。
const memoryAssets = {
  name: 'memory-assets',
  setup(build) {
    build.onResolve({ filter: /^idb$/ }, ({ importer }) => {
      if (importer === join(process.cwd(), 'frontend/src/shared/data/storage.ts')) {
        return { path: 'idb', namespace: 'memory-assets' }
      }
    })
    build.onLoad({ filter: /.*/, namespace: 'memory-assets' }, () => ({ contents: `
      export async function openDB() {
        const assets = new Map()
        const check = store => { if (store !== 'assets') throw new Error('仅支持附件读写') }
        return {
          async put(store, bytes, id) { check(store); assets.set(id, bytes.slice()) },
          async get(store, id) { check(store); return assets.get(id)?.slice() },
        }
      }
    ` }))
  },
}

// IndexedDB、Web Crypto 和图片解码不受 Chrome 虚拟时钟控制。
// 异步用例在本机临时端口加载，收到完成信号后才结束 HTML 响应，让 --dump-dom 等到结果。
function fixtureServer(html, script) {
  let page
  return createServer((req, res) => {
    if (req.url === '/' && !page) {
      page = res
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.write(html)
    } else if (req.url === '/test.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' })
      res.end(script)
    } else if (req.url === '/done' && req.method === 'POST') {
      res.end()
      page?.end()
    } else res.writeHead(404).end()
  })
}

// 使用隔离配置运行编辑器 DOM 检查。
export async function runEditorFixture(contents, { virtualTimeBudget, nativePlatform = '', inMemoryAssets = false, waitForResult = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'motion-editor-'))
  let server
  try {
    const { outputFiles } = await build({
      plugins: [...(inMemoryAssets ? [memoryAssets] : []), {
        name: 'vite-raw',
        setup(build) {
          build.onLoad({ filter: /LICENSE$/ }, async ({ path, suffix }) => {
            if (suffix === '?raw') return { contents: await readFile(path), loader: 'text' }
          })
        },
      }],
      stdin: { resolveDir: process.cwd(), contents },
      bundle: true, loader: { '.css': 'empty' }, jsx: 'automatic', platform: 'browser', format: 'iife', write: false,
      define: { 'import.meta.env': JSON.stringify({ VITE_MOTION_PLATFORM: nativePlatform }) },
      banner: { js: nativePlatform ? 'window.isTauri = true;' : '' },
    })
    const file = join(dir, 'test.html')
    const html = `<meta charset="utf-8"><output></output><script>
      window.finishFixture = data => {
        document.querySelector("output").textContent = encodeURIComponent(JSON.stringify(data))
        ${waitForResult ? "void fetch('/done', { method: 'POST' })" : ''}
      }
    </script><script src="test.js"></script>`
    let url = pathToFileURL(file).href
    if (waitForResult) {
      server = fixtureServer(html, outputFiles[0].contents)
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      url = 'http://127.0.0.1:' + server.address().port
    } else {
      await writeFile(file, html)
      await writeFile(join(dir, 'test.js'), outputFiles[0].contents)
    }
    const args = ['--headless=new', '--no-first-run', '--disable-extensions', '--user-data-dir=' + join(dir, 'profile'),
      ...(virtualTimeBudget ? ['--virtual-time-budget=' + virtualTimeBudget] : []),
      '--dump-dom', url]
    const { stdout } = await promisify(execFile)(chrome, args, { timeout: 60000 })
    const encoded = stdout.match(/<output>([^<]+)<\/output>/)?.[1]
    if (!encoded) throw new Error('Editor DOM fixture did not complete')
    return JSON.parse(decodeURIComponent(encoded))
  } finally {
    server?.close()
    server?.closeAllConnections()
    await rm(dir, { recursive: true, force: true })
  }
}
