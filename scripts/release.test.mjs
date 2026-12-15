import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareRelease } from './release.mjs'
import { validateReleaseNotes } from './release-notes.mjs'

test('桌面发布不依赖 iOS IPA，但要求三种安装包、更新和完整签名', t => {
  const directory = mkdtempSync(join(tmpdir(), 'motion-release-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const notesDirectory = join(directory, 'notes'); mkdirSync(notesDirectory)
  writeFileSync(join(notesDirectory, '1.0.0.md'), '## macOS\n更新\n## Windows\n更新\n## iOS\n更新\n')
  const files = ['macos-arm64.dmg', 'macos-x64.dmg', 'windows-x64.exe', 'macos-arm64.app.tar.gz', 'macos-x64.app.tar.gz']
  for (const name of files) writeFileSync(join(directory, `motion-1.0.0-${name}`), `fixture:${name}`)
  for (const name of ['macos-arm64.app.tar.gz', 'macos-x64.app.tar.gz', 'windows-x64.exe']) writeFileSync(join(directory, `motion-1.0.0-${name}.sig`), `signed:${name}`)
  const result = prepareRelease({ tag: 'v1.0.0', repository: 'bitlap/motion', directory, notesDirectory })
  assert.equal(result.version, '1.0.0')
  const manifest = JSON.parse(readFileSync(join(directory, 'latest.json')))
  assert.equal(manifest.version, '1.0.0')
  assert.deepEqual(Object.keys(manifest.platforms), ['darwin-aarch64', 'darwin-x86_64', 'windows-x86_64'])
  assert.equal(manifest.platforms['windows-x86_64'].url, 'https://github.com/bitlap/motion/releases/download/v1.0.0/motion-1.0.0-windows-x64.exe')
  assert.equal(readFileSync(join(directory, 'SHA256SUMS.txt'), 'utf8').trim().split('\n').length, 5)
  assert.ok(!result.files.some(file => file.endsWith('.ipa')))
  const signature = join(directory, 'motion-1.0.0-windows-x64.exe.sig')
  rmSync(signature)
  assert.throws(() => prepareRelease({ tag: 'v1.0.0', repository: 'bitlap/motion', directory, notesDirectory }), /ENOENT/)
  writeFileSync(signature, 'signed:windows-x64.exe')
  rmSync(join(directory, 'motion-1.0.0-windows-x64.exe'))
  assert.throws(() => prepareRelease({ tag: 'v1.0.0', repository: 'bitlap/motion', directory, notesDirectory }), /ENOENT/)
})

test('拒绝旧 iOS 标签、平台后缀以及不完整版本', () => {
  for (const tag of ['ios-v1.0.0', 'v1.0.0-ios', 'v1.0.0-macOS', 'v1.0', 'v1.0.0-rc.1']) {
    assert.throws(() => prepareRelease({ tag, repository: 'bitlap/motion' }), /发布标签/)
  }
})

// 在当前系统模拟 Git 的 CRLF 检出，不依赖 Windows runner 才发现版本误判。
test('CRLF 检出的所有版本文件可校验，真实版本差异仍被拒绝', t => {
  const directory = mkdtempSync(join(tmpdir(), 'motion-versions-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  mkdirSync(join(directory, 'native'))
  const root = fileURLToPath(new URL('..', import.meta.url))
  for (const file of ['package.json', 'package-lock.json', 'native/Cargo.toml', 'native/Cargo.lock', 'native/tauri.conf.json', 'native/tauri.ios.conf.json']) {
    writeFileSync(join(directory, file), readFileSync(join(root, file), 'utf8').replace(/\r?\n/g, '\r\n'))
  }
  const version = JSON.parse(readFileSync(join(directory, 'package.json'))).version
  const check = () => spawnSync(process.execPath, [join(root, 'scripts/check-release.mjs'), 'desktop'], { cwd: directory, env: { ...process.env, RELEASE_TAG: `v${version}` }, encoding: 'utf8' })
  assert.equal(check().status, 0)
  const ios = join(directory, 'native/tauri.ios.conf.json')
  writeFileSync(ios, JSON.stringify({ version: '999.0.0' }))
  assert.notEqual(check().status, 0)
})

test('新版发布说明要求四平台实质内容，保留旧版本重跑范围并兼容 CRLF', () => {
  const old = '## macOS\nMac 更新\n## Windows\nWindows 更新\n## iOS\niOS 更新\n'
  assert.deepEqual(validateReleaseNotes('1.0.5', old), ['macOS', 'Windows', 'iOS'])
  const current = old + '## Android\nAndroid 更新\n'
  for (const version of ['1.0.6', '1.1.0', '2.0.0']) {
    assert.throws(() => validateReleaseNotes(version, old), /Android/)
    assert.equal(validateReleaseNotes(version, current.replace(/\n/g, '\r\n')).length, 4)
    assert.throws(() => validateReleaseNotes(version, old + '## Android\n  \n'), /Android/)
    assert.throws(() => validateReleaseNotes(version, current + '## Android\n重复\n'), /Android/)
    assert.throws(() => validateReleaseNotes(version, current.replace('## Windows', '### Windows')), /Windows/)
  }
})
