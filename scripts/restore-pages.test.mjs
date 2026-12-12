import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: { contents: "export * from './frontend/src/shared/workspace/pages/restore-pages'; export {accessiblePages} from './frontend/src/shared/data/model'", resolveDir: process.cwd() },
  bundle: true, write: false, format: 'cjs', platform: 'node',
})
const module = { exports: {} }
runInNewContext(outputFiles[0].text, { module, exports: module.exports, navigator: { languages: ['zh-CN'] } })
const { restoreTrashedPage, RestoreConflictError, accessiblePages } = module.exports
const page = (id, title = '文档', extra = {}) => ({ id, title, parentId: null, icon: 'file', favorite: false,
  blocks: [{ id: `${id}-block`, kind: 'text', text: id }], updatedAt: '2026-12-13T00:00:00Z', ...extra })
const workspace = (...pages) => ({ version: 1, homeId: 'home', pages: [page('home', '工作台'), ...pages], assets: {} })

test('恢复同名文档先提示选择，不修改原资料', () => {
  const current = workspace(page('existing'), page('returning', '文档', { deleted: true }))
  assert.throws(() => restoreTrashedPage(current, 'returning'), error => {
    assert.ok(error instanceof RestoreConflictError)
    assert.equal(error.workspace, current)
    assert.equal(error.collisions[0].existing[0].id, 'existing')
    return true
  })
  assert.equal(current.pages.find(p => p.id === 'returning').deleted, true)
})

test('保留冲突副本生成不重名名称，保留原标识、子页面及附件', () => {
  const current = workspace(page('existing'), page('copy', '文档（恢复冲突）'), page('returning', '文档', { deleted: true }),
    page('child', '子页面', { parentId: 'returning' }))
  current.assets.file = { name: 'file.txt', size: 1, type: 'text/plain' }
  const next = restoreTrashedPage(current, 'returning', { mode: 'copy', expected: current })
  assert.equal(next.pages.find(p => p.id === 'returning').title, '文档（恢复冲突） (2)')
  assert.equal(next.pages.find(p => p.id === 'existing').deleted, undefined)
  assert.ok(accessiblePages(next.pages).some(p => p.id === 'child'))
  assert.equal(next.assets, current.assets)
})

test('覆盖将现有同名文档及其子树留在回收站，恢复文档重新可见', () => {
  const current = workspace(page('existing'), page('child', '子页面', { parentId: 'existing' }), page('returning', '文档', { deleted: true }))
  const next = restoreTrashedPage(current, 'returning', { mode: 'overwrite', expected: current })
  assert.equal(next.pages.find(p => p.id === 'existing').deleted, true)
  assert.equal(next.pages.find(p => p.id === 'existing').blocks[0].text, 'existing')
  assert.equal(next.pages.find(p => p.id === 'returning').deleted, false)
  assert.equal(accessiblePages(next.pages).some(p => p.id === 'child'), false)
  assert.equal(next.pages.length, current.pages.length)
})

test('不同父目录的同名文档不互相覆盖或弹出冲突', () => {
  const current = workspace(page('folder', '目录'), page('existing'), page('returning', '文档', { deleted: true, parentId: 'folder' }))
  assert.equal(restoreTrashedPage(current, 'returning').pages.find(p => p.id === 'returning').title, '文档')
})

test('恢复子页面时同时检查重新可见的祖先目录', () => {
  const current = workspace(page('existing', '目录'), page('folder', '目录', { deleted: true }),
    page('returning', '文档', { deleted: true, parentId: 'folder' }))
  assert.throws(() => restoreTrashedPage(current, 'returning'), error => error.collisions[0].page.id === 'folder')
  const next = restoreTrashedPage(current, 'returning', { mode: 'copy', expected: current })
  assert.equal(next.pages.find(p => p.id === 'folder').title, '目录（恢复冲突）')
  assert.equal(next.pages.find(p => p.id === 'returning').parentId, 'folder')
})

test('确认期间资料变动时重新提示，不能沿用旧确认覆盖新编辑', () => {
  const current = workspace(page('existing'), page('returning', '文档', { deleted: true }))
  const changed = { ...current, pages: current.pages.map(p => p.id === 'existing' ? { ...p, title: '文档', revision: 2 } : p) }
  assert.throws(() => restoreTrashedPage(changed, 'returning', { mode: 'overwrite', expected: current }), error =>
    error instanceof RestoreConflictError && error.changed && error.workspace === changed)
  assert.equal(changed.pages.find(p => p.id === 'existing').deleted, undefined)
})

test('覆盖同名工作台后首页指向恢复的文档，原工作台仍可从回收站找回', () => {
  const current = workspace(page('returning', '工作台', { deleted: true }))
  const next = restoreTrashedPage(current, 'returning', { mode: 'overwrite', expected: current })
  assert.equal(next.homeId, 'returning')
  assert.equal(next.pages.find(p => p.id === 'home').deleted, true)
  assert.equal(next.pages.find(p => p.id === next.homeId).deleted, false)
})
