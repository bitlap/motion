import { readFile, readdir, writeFile, mkdir, access } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'

// 依赖清单由锁文件和本机已安装包生成，保留上游版权及许可原文。
const root = JSON.parse(await readFile('package.json', 'utf8'))
const records = new Map()
async function texts(directory, extra) {
  const names = (await readdir(directory)).filter(name => /^(licen[cs]e|copying|notice)([-_.]|$)/i.test(name))
  if (extra) names.push(extra)
  const result = []
  for (const name of new Set(names)) {
    try { result.push({ name, text: await readFile(join(directory, name), 'utf8') }) } catch { /* 目录形式的许可由包的声明和来源链接保留。 */ }
  }
  return result
}
async function npmPackage(name, parent) {
  let directory = parent
  let manifest
  while (true) {
    const path = join(directory, 'node_modules', name, 'package.json')
    try { await access(path); manifest = path; break } catch {}
    const next = dirname(directory)
    if (next === directory) throw new Error(`找不到运行依赖 ${name}`)
    directory = next
  }
  const packageDirectory = dirname(manifest)
  const pkg = JSON.parse(await readFile(manifest, 'utf8'))
  const id = `npm:${pkg.name}@${pkg.version}`
  if (records.has(id)) return
  records.set(id, { name: pkg.name, version: pkg.version, license: typeof pkg.license === 'string' ? pkg.license : 'SEE LICENSE', source: `https://www.npmjs.com/package/${pkg.name}/v/${pkg.version}`, texts: await texts(packageDirectory) })
  for (const child of Object.keys(pkg.dependencies ?? {})) await npmPackage(child, packageDirectory)
  for (const child of Object.keys(pkg.optionalDependencies ?? {})) {
    try { await npmPackage(child, packageDirectory) } catch { /* 不包含未安装的可选平台包。 */ }
  }
}
for (const name of Object.keys(root.dependencies)) await npmPackage(name, resolve('.'))
const metadata = JSON.parse(execFileSync('rustup', ['run', 'stable', 'cargo', 'metadata', '--format-version', '1', '--locked', '--manifest-path', 'native/Cargo.toml', '--filter-platform', 'x86_64-apple-ios'], { maxBuffer: 32 * 1024 * 1024 }).toString())
const upstream = new Map()
async function rustTexts(pkg) {
  const directory = dirname(pkg.manifest_path)
  const local = await texts(directory, pkg.license_file)
  if (local.length || !pkg.repository) return local
  const repo = pkg.repository.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1]
  let revision
  try { revision = JSON.parse(await readFile(join(directory, '.cargo_vcs_info.json'), 'utf8')).git.sha1 } catch { return local }
  if (!repo || !/^[a-f0-9]{40}$/.test(revision)) return local
  const key = `${repo}@${revision}`
  if (!upstream.has(key)) {
    upstream.set(key, Promise.all(['LICENSE', 'LICENSE.txt', 'LICENSE.md', 'LICENSE-MIT', 'LICENSE-APACHE', 'LICENSE_MIT', 'LICENSE_APACHE', 'COPYING', 'NOTICE'].map(async name => {
      try {
        const response = await fetch(`https://raw.githubusercontent.com/${repo}/${revision}/${name}`, { signal: AbortSignal.timeout(15000) })
        return response.ok ? { name, text: await response.text() } : null
      } catch { return null }
    })).then(values => values.filter(Boolean)))
  }
  const result = await upstream.get(key)
  if (!result.length && pkg.license === 'MPL-2.0') {
    const response = await fetch('https://www.mozilla.org/media/MPL/2.0/index.f75d2927d3c1.txt', { signal: AbortSignal.timeout(15000) })
    if (!response.ok) throw new Error(`无法获取 ${pkg.name} 的 MPL 许可原文`)
    return [{ name: 'MPL-2.0 (Mozilla)', text: await response.text() }]
  }
  return result
}
for (const pkg of metadata.packages) {
  if (!pkg.source) continue
  records.set(`cargo:${pkg.name}@${pkg.version}`, { name: pkg.name, version: pkg.version, license: pkg.license ?? 'SEE LICENSE', source: `https://crates.io/crates/${pkg.name}/${pkg.version}`, texts: await rustTexts(pkg) })
}
const missing = [...records.values()].filter(item => !item.texts.length)
if (missing.length) throw new Error(`缺少许可原文：${missing.map(item => item.name).join(', ')}`)
await mkdir('frontend/src/shared/generated', { recursive: true })
await writeFile('frontend/src/shared/generated/open-source.json', JSON.stringify([...records.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version)), null, 2) + '\n')
console.log(`已生成 ${records.size} 项依赖的许可声明。`)
