import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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

// 使用隔离配置运行编辑器 DOM 检查，不启动开发服务器。
export async function runEditorFixture(contents, { virtualTimeBudget, nativePlatform = '', inMemoryAssets = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'motion-editor-'))
  try {
    const { outputFiles } = await build({
      plugins: inMemoryAssets ? [memoryAssets] : [],
      stdin: { resolveDir: process.cwd(), contents },
      bundle: true, loader: { '.css': 'empty' }, jsx: 'automatic', platform: 'browser', format: 'iife', write: false,
      define: { 'import.meta.env': JSON.stringify({ VITE_MOTION_PLATFORM: nativePlatform }) },
      banner: { js: nativePlatform ? 'window.isTauri = true;' : '' },
    })
    const file = join(dir, 'test.html')
    await writeFile(file, '<meta charset="utf-8"><output></output><script>window.finishFixture = data => document.querySelector("output").textContent = encodeURIComponent(JSON.stringify(data))</script><script src="test.js"></script>')
    await writeFile(join(dir, 'test.js'), outputFiles[0].contents)
    const args = ['--headless=new', '--no-first-run', '--disable-extensions', '--user-data-dir=' + join(dir, 'profile'),
      ...(virtualTimeBudget ? ['--virtual-time-budget=' + virtualTimeBudget] : []),
      '--dump-dom', pathToFileURL(file).href]
    const { stdout } = await promisify(execFile)(chrome, args, { timeout: 60000 })
    const encoded = stdout.match(/<output>([^<]+)<\/output>/)?.[1]
    if (!encoded) throw new Error('Editor DOM fixture did not complete')
    return JSON.parse(decodeURIComponent(encoded))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
