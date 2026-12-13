import { execFile, spawnSync } from 'node:child_process'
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

// 使用隔离配置运行编辑器 DOM 检查，不启动开发服务器。
export async function runEditorFixture(contents, { virtualTimeBudget } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'motion-editor-'))
  try {
    const { outputFiles } = await build({
      stdin: { resolveDir: process.cwd(), contents },
      bundle: true, platform: 'browser', format: 'iife', write: false,
      define: { 'import.meta.env.VITE_MOTION_PLATFORM': '""' },
    })
    const file = join(dir, 'test.html')
    await writeFile(file, '<meta charset="utf-8"><output></output><script>window.finishFixture = data => document.querySelector("output").textContent = encodeURIComponent(JSON.stringify(data))</script><script src="test.js"></script>')
    await writeFile(join(dir, 'test.js'), outputFiles[0].contents)
    const args = ['--headless=new', '--no-first-run', '--disable-extensions', '--user-data-dir=' + join(dir, 'profile'),
      ...(virtualTimeBudget ? ['--virtual-time-budget=' + virtualTimeBudget] : []),
      '--dump-dom', pathToFileURL(file).href]
    const mac = process.platform === 'darwin'
    // 按硬件选择 Chrome 架构，兼容 Intel 和 Rosetta 下运行的 Node。
    const arm = mac && (process.arch === 'arm64' || spawnSync('/usr/sbin/sysctl', ['-in', 'hw.optional.arm64'], { encoding: 'utf8' }).stdout?.trim() === '1')
    const { stdout } = await promisify(execFile)(mac ? '/usr/bin/arch' : chrome,
      mac ? [arm ? '-arm64' : '-x86_64', chrome, ...args] : args, { timeout: 30000 })
    const encoded = stdout.match(/<output>([^<]+)<\/output>/)?.[1]
    if (!encoded) throw new Error('Editor DOM fixture did not complete')
    return JSON.parse(decodeURIComponent(encoded))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
