import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { build } from 'esbuild'

// 使用真实页面树和快照解析器；只隔离文件读写，验证删除标记与内容一起保存。
const bundled = await build({
  stdin: { contents: "export * from './frontend/src/shared/workspace/spaces/spaces'; export * from './frontend/src/shared/workspace/navigation/page-tree'; export * from './frontend/src/shared/data/archive/archive'; export * from './frontend/src/shared/sync/deletions'", resolveDir: process.cwd() },
  bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{ name: 'isolated-storage', setup(build) {
    build.onResolve({ filter: /\/storage$|^\.\/storage$/ }, () => ({ path: 'storage', namespace: 'fixture' }))
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const saveWorkspace=(...args)=>globalThis.workspaceSave(...args);export const loadWorkspace=async()=>undefined;export const saveWorkspacePair=async()=>{};export const blobBuffer=bytes=>new Uint8Array(bytes).buffer; export const safeAssetId=s=>/^[a-f0-9]{64}$/.test(s); export const readAsset=async()=>{throw Error("文件读写不应在此调用")};export const writeAsset=readAsset;export const hashAsset=readAsset' }))
  } }],
})
if (!globalThis.crypto) globalThis.crypto = webcrypto
const { projectSession, installSyncedWorkspace, purgeTrashedPages, readSnapshot, pageFingerprint, transferPages } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)
const page = (id, extra = {}) => ({ id, title: id, icon: 'file', parentId: null, favorite: false,
  blocks: [{ id: `${id}-body`, kind: 'text', text: '正文' }], updatedAt: '2026-12-13T00:00:00.000Z', ...extra })
const workspace = (...pages) => ({ version: 1, homeId: 'home', pages: [page('home'), ...pages], assets: {} })

test('永久删除整个子树同时保留指纹，首页不可清除，备份往返不丢删除标记', () => {
  const original = workspace(page('a', { deleted: true }), page('child', { parentId: 'a' }))
  const next = purgeTrashedPages(original, ['a', 'home'])
  assert.deepEqual(next.pages.map(page => page.id), ['home'])
  assert.deepEqual(next.purgedPages.a, [pageFingerprint(original.pages[1])])
  assert.deepEqual(next.purgedPages.child, [pageFingerprint(original.pages[2])])
  assert.equal(original.pages.length, 3, '不修改正在保存的旧快照')
  assert.deepEqual(readSnapshot(JSON.stringify(next)), next)
})

test('删除标记格式损坏或与现存页面重叠时拒绝导入', () => {
  assert.throws(() => readSnapshot(JSON.stringify({ ...workspace(), purgedPages: { a: ['invalid'] } })), /文档删除记录格式无效/)
  assert.throws(() => readSnapshot(JSON.stringify({ ...workspace(), purgedPages: { home: ['a'.repeat(64)] } })), /不能重复出现/)
})

test('跨空间移动保持可逆，移回原空间不会与永久删除标记冲突', () => {
  const source = workspace(page('a'), page('child', { parentId: 'a' }))
  const destination = { ...workspace(), homeId: 'other-home', pages: [page('other-home')] }
  const moved = transferPages(source, destination, 'a', null)
  assert.deepEqual(moved.source.pages.map(page => page.id), ['home'])
  assert.equal(moved.source.purgedPages, undefined)
  assert.ok(moved.destination.pages.some(page => page.id === 'a'))
  assert.ok(moved.destination.pages.some(page => page.id === 'child'))
  assert.equal(moved.destination.purgedPages, undefined)
  const returned = transferPages(moved.destination, moved.source, 'a', null)
  assert.deepEqual(returned.destination.pages.map(page => page.id), ['home', 'a', 'child'])
  assert.deepEqual(readSnapshot(JSON.stringify(returned.destination)).pages, returned.destination.pages)
  assert.equal(returned.destination.purgedPages, undefined)
  const previouslyPurged = { ...destination, purgedPages: { a: [pageFingerprint(source.pages[1])] } }
  assert.throws(() => transferPages(source, previouslyPurged, 'a', null), /请先复制页面后再移动/)
})

test('同步恢复使用磁盘基线比较，其他窗口已写入新资料时停止覆盖', async () => {
  const original = workspace(page('a')), next = workspace(page('b'))
  const session = projectSession('custom', original)
  let persisted = workspace(page('another-window'))
  globalThis.workspaceSave = async (id, value, expected) => {
    assert.equal(id, 'custom')
    assert.deepEqual(expected, original)
    if (JSON.stringify(persisted) !== JSON.stringify(expected)) throw Error('其他窗口修改')
    persisted = value
  }
  await assert.rejects(installSyncedWorkspace(session, next, original), /其他窗口修改/)
  assert.equal(session.snapshot().workspace, original)
  assert.equal(persisted.pages[1].id, 'another-window')
  persisted = original
  await installSyncedWorkspace(session, next, original)
  assert.equal(persisted, next)
  assert.equal(session.snapshot().workspace, next)
})
