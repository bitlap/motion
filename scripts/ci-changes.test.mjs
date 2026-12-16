import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ciScope, changedPaths } from './ci-changes.mjs'

const all = { frontend: true, desktop: true, ios: true }
test('文档不启动编译，共享和未知文件检查全部平台', () => {
  assert.deepEqual(ciScope(['README.md', 'README.en.md', 'CONTRIBUTING.md', 'RELEASE_CHECKLIST.md', 'AGENTS.md', 'docs/images/ios/sample.png', 'site/build.py', 'site/style.css', '.github/workflows/pages.yml']), { frontend: false, desktop: false, ios: false })
  for (const path of ['native/src/shared/sync/mod.rs', 'native/plugins/motion-mobile/src/transfer.rs', 'native/plugins/motion-mobile/src/mobile.rs', 'native/plugins/motion-mobile/Cargo.toml', 'native/plugins/motion-mobile/android/build.gradle.kts', 'native/Cargo.lock', 'native/tauri.conf.json', 'package-lock.json', '.github/workflows/ci.yml', 'unknown-file']) {
    assert.deepEqual(ciScope([path]), all, path)
  }
})

test('平台专属修改仍检查共享前端，混合修改覆盖双方', () => {
  for (const path of ['native/src/platform/desktop/update.rs', 'native/src/platform/macos/menu.rs', 'native/tauri.icloud.conf.json', 'scripts/desktop.mjs']) {
    assert.deepEqual(ciScope([path]), { frontend: true, desktop: true, ios: false }, path)
  }
  for (const path of ['native/ios/project.yml', 'native/plugins/motion-mobile/ios/Sources/Plugin.swift', 'native/tauri.ios.conf.json', 'scripts/ios-rust.mjs', 'scripts/setup-ios-ci.sh']) {
    assert.deepEqual(ciScope([path]), { frontend: true, desktop: false, ios: true }, path)
  }
  assert.deepEqual(ciScope(['native/ios/project.yml', 'scripts/desktop.mjs']), all)
})


test('纯前端和发布工作流调整不启动原生编译', () => {
  for (const path of ['frontend/src/shared/ui/styles.css', 'frontend/src/platform/mobile/viewport.ts',
    'frontend/src/platform/desktop/SoftwareUpdate.tsx', 'frontend/vite.config.ts',
    'scripts/sign-android.py', 'scripts/workflow-policy.test.mjs',
    '.github/workflows/android.yml', '.github/workflows/desktop.yml', '.github/workflows/ios-testflight.yml',
    '.github/workflows/macos-testflight.yml', '.github/workflows/release-validation.yml']) {
    assert.deepEqual(ciScope([path]), { frontend: true, desktop: false, ios: false }, path)
  }
  assert.deepEqual(ciScope(['frontend/src/shared/ui/styles.css', 'native/src/platform/desktop/mod.rs']),
    { frontend: true, desktop: true, ios: false })
})

test('手动执行、首次推送及缺失历史采用完整检查', () => {
  const fail = () => { throw new Error('missing history') }
  assert.equal(changedPaths({ event: 'workflow_dispatch' }), null)
  assert.equal(changedPaths({ base: '000000', event: 'push' }), null)
  assert.equal(changedPaths({ event: 'push' }), null)
  assert.equal(changedPaths({ base: 'missing', event: 'push' }, fail), null)
})

test('Git 比较覆盖多提交推送、删除、跨平台重命名及 PR merge base', t => {
  const root = mkdtempSync(join(tmpdir(), 'motion-ci-scope-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  git(['init', '-b', 'master'])
  git(['config', 'user.email', 'ci@example.invalid'])
  git(['config', 'user.name', 'CI test'])
  const commit = message => { git(['add', '-A']); git(['commit', '-qm', message]); return git(['rev-parse', 'HEAD']).trim() }
  writeFileSync(join(root, 'old.txt'), 'first')
  const base = commit('base')
  git(['checkout', '-qb', 'feature'])
  renameSync(join(root, 'old.txt'), join(root, 'new.txt'))
  commit('rename')
  writeFileSync(join(root, 'second.txt'), 'second')
  const head = commit('second')
  assert.deepEqual(changedPaths({ base, head, event: 'push' }, git).sort(), ['new.txt', 'old.txt', 'second.txt'])
  git(['checkout', '-q', 'master'])
  writeFileSync(join(root, 'base-only.txt'), 'base changed')
  const updatedBase = commit('advance base')
  assert.deepEqual(changedPaths({ base: updatedBase, head, event: 'pull_request' }, git).sort(), ['new.txt', 'old.txt', 'second.txt'])
})

// 整个 PR 的路径求并集；不能因最后一次提交只有网页而漏掉前面的原生变更。
test('官网单独修改跳过全部应用构建，混合及重命名改动保留原生检查', () => {
  const website = ['site/build.py', 'site/style.css', 'site/copy.json', '.github/workflows/pages.yml',
    'docs/images/desktop/desktop-document.jpg', 'docs/images/ios/iphone-document.png', 'README.md']
  const skipped = { frontend: false, desktop: false, ios: false }
  assert.deepEqual(ciScope(website), skipped)
  assert.deepEqual(ciScope([...website, 'scripts/render-app-store-screenshots.mjs',
    'scripts/app-store/screenshots.json', 'scripts/app-store/screenshot.html']), skipped)
  assert.deepEqual(ciScope(['scripts/app-store/upload.mjs']), all)
  assert.deepEqual(ciScope([...website, 'frontend/src/shared/ui/AppInformation.tsx']), { frontend: true, desktop: false, ios: false })
  assert.deepEqual(ciScope([...website, 'native/src/shared/storage/local.rs']), all)
  assert.deepEqual(ciScope(['native/src/shared/old.rs', 'site/new.rs']), all)
  assert.deepEqual(ciScope(['site/old.rs', 'native/src/shared/new.rs']), all)
  for (const path of ['scripts/ci-changes.mjs', 'scripts/ci-changes.test.mjs', 'scripts/release-notes.mjs', 'scripts/check-release-notes.mjs']) {
    assert.deepEqual(ciScope([path]), { frontend: true, desktop: false, ios: false }, path)
  }
})
