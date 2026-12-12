import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const encode = value => new TextEncoder().encode(JSON.stringify(value))
const clone = value => JSON.parse(JSON.stringify(value))
const { outputFiles } = await build({
  stdin: { contents: "export * from './frontend/src/shared/sync/merge-documents'; export * from './frontend/src/shared/sync/sync-spaces'", resolveDir: process.cwd() },
  bundle: true, write: false, format: 'cjs', platform: 'node',
  plugins: [{ name: 'memory-sync', setup(build) {
    build.onResolve({ filter: /^\.\.\/(i18n|data\/(archive\/archive|model|storage))$/ }, ({ path }) => ({ path, namespace: 'fixture' }))
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents:
      path.endsWith('i18n') ? 'export const translate=s=>s' :
      path.endsWith('archive') ? 'export const readSnapshot=JSON.parse' :
      path.endsWith('model') ? 'export const defaultSpaceId="default", isDefaultSpaceName=s=>["默认空间","Default space"].includes(s), key=mock.randomUUID' :
      'export const hashAsset=async b=>mock.hash(b), safeAssetId=s=>/^[a-f0-9]{64}$/.test(s), readAsset=async id=>mock.assets.get(id), writeAsset=async(id,bytes)=>{mock.assets.set(id,bytes)}',
    }))
  } }],
})
const module = { exports: {} }
const mock = { hash, randomUUID, assets: new Map() }
runInNewContext(outputFiles[0].text, { module, exports: module.exports, mock, TextEncoder, TextDecoder, Uint8Array })
const { mergeDocuments, syncSpaces } = module.exports
const page = (id, text, extra = {}) => ({ id, title: id, parentId: null, icon: 'file', favorite: false,
  updatedAt: '2026-12-13T00:00:00Z', blocks: [{ id: `${id}-block`, kind: 'text', text }], ...extra })
const workspace = (...pages) => ({ version: 1, homeId: 'home', assets: {}, pages: [page('home', ''), ...pages] })
const merge = (branches, base) => clone(mergeDocuments(branches, base))

test('不同文档的并发编辑按基线合并，不复制工作台或空间', () => {
  const base = workspace(page('a', 'old-a'), page('b', 'old-b'))
  const left = workspace(page('a', 'new-a'), page('b', 'old-b'))
  const right = workspace(page('a', 'old-a'), page('b', 'new-b'))
  const result = merge([left, right], base)
  assert.equal(result.conflicts, 0)
  assert.equal(result.workspace.pages.length, 3)
  assert.deepEqual(result.workspace.pages.filter(p => p.id !== 'home').map(p => p.blocks[0].text), ['new-a', 'new-b'])
})

test('同一文档冲突仅产生一份文档副本，次序反转仍得到相同结果', () => {
  const base = workspace(page('a', 'base'), page('b', 'unchanged'))
  const left = workspace(page('a', 'left'), page('b', 'unchanged'))
  const right = workspace(page('a', 'right'), page('b', 'unchanged'))
  const result = merge([left, right], base)
  assert.equal(result.conflicts, 1)
  assert.equal(result.workspace.pages.length, 4)
  assert.deepEqual(result, merge([right, left], base))
  assert.deepEqual(new Set(result.workspace.pages.filter(p => p.id === 'a' || p.syncConflict).map(p => p.blocks[0].text)), new Set(['left', 'right']))
  assert.equal(result.workspace.pages.filter(p => p.id === 'home').length, 1)
})

test('重复合并同一远端版本不增加副本，也不覆盖已编辑的副本', () => {
  const base = workspace(page('a', 'base'))
  const left = workspace(page('a', 'left'))
  const right = workspace(page('a', 'right'))
  const first = merge([left, right], base).workspace
  assert.equal(merge([first, right], base).workspace.pages.length, first.pages.length)
  first.pages.find(p => p.syncConflict).blocks[0].text = '副本上的新编辑'
  const again = merge([first, right], base).workspace
  assert.equal(again.pages.length, first.pages.length)
  assert.ok(again.pages.some(p => p.blocks[0].text === '副本上的新编辑'))
})

test('单方删除生效，删除与编辑冲突则留下可见的编辑副本', () => {
  const base = workspace(page('a', 'base'))
  const deletion = workspace()
  assert.equal(merge([deletion, base], base).workspace.pages.some(p => p.id === 'a'), false)
  const conflict = merge([deletion, workspace(page('a', 'edited'))], base)
  assert.equal(conflict.conflicts, 1)
  assert.equal(conflict.workspace.pages.find(p => p.id === 'a').deleted, true)
  assert.equal(conflict.workspace.pages.find(p => p.syncConflict).deleted, false)
  assert.equal(conflict.workspace.pages.find(p => p.syncConflict).blocks[0].text, 'edited')
})

test('冲突数据库副本有自己的记录子树，块引用和历史引用指向对应副本', () => {
  const record = page('record', 'row', { row: true, parentId: 'db' })
  const db = text => page('db', text, { database: { fields: [], rows: [{ pageId: 'record', values: {} }], view: 'table' } })
  const result = merge([workspace(db('left'), record), workspace(db('right'), record)]).workspace
  const copy = result.pages.find(p => p.syncConflict?.pageId === 'db')
  const row = result.pages.find(p => p.id === copy.database.rows[0].pageId)
  assert.notEqual(row.id, 'record')
  assert.equal(row.parentId, copy.id)
  assert.equal(result.pages.find(p => p.id === 'record').parentId, 'db')
})

test('没有共同基线时保留缺页和不同正文，保存时间变化不制造冲突', () => {
  const left = workspace(page('a', 'same'))
  const right = workspace(page('a', 'same', { updatedAt: '2026-12-13T01:00:00Z', revision: 7 }), page('b', 'new'))
  const result = merge([left, right])
  assert.equal(result.conflicts, 0)
  assert.equal(result.workspace.pages.length, 3)
  assert.equal(result.workspace.pages.find(p => p.id === 'a').revision, 7)
})

function storage() {
  const disk = new Map()
  return { getItem: key => disk.get(key), setItem: (key, value) => disk.set(key, value) }
}
function device(initial) {
  const space = { id: 'shared-space', name: '工作' }
  let current = clone(initial)
  return { storage: storage(), repo: {
    catalog: async () => ({ spaces: [space] }), load: async () => clone(current),
    apply: async (target, next, expected) => {
      assert.equal(target.id, space.id, '不能创建冲突空间')
      if (expected) assert.deepEqual(clone(expected.workspace), current)
      current = clone(next)
    },
  }, get: () => clone(current), edit: next => { current = clone(next) } }
}
function remoteStore() {
  const data = new Map()
  return { data, listHeads: async () => [...data.keys()].filter(key => key.includes('/devices/')),
    get: async key => data.get(key), put: async (key, value) => { data.set(key, value) }, hasAsset: async key => data.has(key) }
}

test('完整同步：不同文档改动自动合并，同文档冲突确认后仅在原空间保留两文档并收敛', async () => {
  const remote = remoteStore(), initial = workspace(page('a', 'base'), page('b', 'old-b'))
  const a = device(initial), b = device(initial)
  const sync = (client, options) => syncSpaces(remote, client.repo, client.storage, 'target', options)
  assert.equal((await sync(a)).errors.length, 0)
  assert.equal((await sync(b)).errors.length, 0)
  a.edit(workspace(page('a', 'left'), page('b', 'old-b')))
  b.edit(workspace(page('a', 'base'), page('b', 'new-b')))
  await sync(a)
  const automatic = await sync(b)
  assert.equal(automatic.conflicts.length, 0)
  assert.equal(automatic.errors.length, 0)
  assert.equal(b.get().pages.find(p => p.id === 'a').blocks[0].text, 'left')
  await sync(a)
  const aChanged = a.get(), bChanged = b.get()
  aChanged.pages.find(p => p.id === 'a').blocks[0].text = 'concurrent-a'
  bChanged.pages.find(p => p.id === 'a').blocks[0].text = 'concurrent-b'
  a.edit(aChanged); b.edit(bChanged)
  await sync(a)
  assert.equal((await sync(b)).conflicts.length, 1)
  assert.equal(b.get().pages.length, 3)
  const resolved = await sync(b, { resolveConflicts: true })
  assert.equal(resolved.errors.length, 0)
  assert.equal(b.get().pages.length, 4)
  assert.equal((await sync(a)).errors.length, 0)
  assert.deepEqual(a.get(), b.get())
  assert.equal((await sync(b)).errors.length, 0)
  assert.equal(b.get().pages.length, 4)
  assert.ok([...remote.data.keys()].every(key => !key.startsWith('conflict-')))
})

test('附件元数据与文件在原空间合并，两端附件均可保留', async () => {
  const remote = remoteStore(), bytes = encode('file'), id = hash(bytes)
  mock.assets.set(id, bytes)
  const left = workspace(page('a', 'left'))
  const right = workspace(page('a', 'right', { blocks: [{ id: 'file-block', kind: 'file', text: '', asset: id }] }))
  right.assets[id] = { name: 'file.txt', type: 'text/plain', size: bytes.byteLength }
  const a = device(left), b = device(right)
  await syncSpaces(remote, a.repo, a.storage, 'attachments')
  const result = await syncSpaces(remote, b.repo, b.storage, 'attachments', { resolveConflicts: true })
  assert.equal(result.errors.length, 0)
  assert.ok(b.get().assets[id])
  assert.ok(b.get().pages.some(p => p.blocks.some(block => block.asset === id)))
  assert.ok(remote.data.has(`assets/${id}`))
})

test('双方同时发布和处理冲突后收敛为同一原空间，不无限生成文档副本', async () => {
  const remote = remoteStore(), initial = workspace(page('a', 'base'))
  const a = device(initial), b = device(initial)
  const sync = (client, options) => syncSpaces(remote, client.repo, client.storage, 'concurrent', options)
  await sync(a); await sync(b)
  a.edit(workspace(page('a', 'left'))); b.edit(workspace(page('a', 'right')))
  await Promise.all([sync(a), sync(b)])
  const resolved = await Promise.all([sync(a, { resolveConflicts: true }), sync(b, { resolveConflicts: true })])
  assert.ok(resolved.every(result => !result.errors.length))
  await sync(a); await sync(b)
  assert.deepEqual(a.get(), b.get())
  assert.equal(a.get().pages.length, 3)
})

test('首次加入设备读取多个远端分叉时在同一空间恢复两份文档', async () => {
  const remote = remoteStore(), a = device(workspace(page('a', 'base'))), b = device(workspace(page('a', 'base')))
  const sync = client => syncSpaces(remote, client.repo, client.storage, 'fresh-device')
  await sync(a); await sync(b)
  a.edit(workspace(page('a', 'left'))); b.edit(workspace(page('a', 'right')))
  await Promise.all([sync(a), sync(b)])
  const applied = []
  const repo = { catalog: async () => ({ spaces: [] }), load: async () => { throw Error('no local space') },
    apply: async (space, workspace) => applied.push({ space, workspace }) }
  const result = await syncSpaces(remote, repo, storage(), 'fresh-device', { resolveConflicts: true })
  assert.equal(result.errors.length, 0)
  assert.equal(applied.length, 1)
  assert.equal(applied[0].space.id, 'shared-space')
  assert.equal(applied[0].workspace.pages.length, 3)
})

test('本地安装合并结果后上传失败，再次同步不丢文档且不重复复制', async () => {
  const remote = remoteStore(), initial = workspace(page('a', 'base'))
  const a = device(initial), b = device(initial)
  await syncSpaces(remote, a.repo, a.storage, 'retry')
  await syncSpaces(remote, b.repo, b.storage, 'retry')
  a.edit(workspace(page('a', 'left'))); b.edit(workspace(page('a', 'right')))
  await syncSpaces(remote, a.repo, a.storage, 'retry')
  const put = remote.put
  remote.put = async () => { throw Error('network failure') }
  const failed = await syncSpaces(remote, b.repo, b.storage, 'retry', { resolveConflicts: true })
  assert.equal(failed.errors.length, 1)
  assert.equal(b.get().pages.length, 3)
  remote.put = put
  const retried = await syncSpaces(remote, b.repo, b.storage, 'retry', { resolveConflicts: true })
  assert.equal(retried.errors.length, 0)
  assert.equal(b.get().pages.length, 3)
})

test('冲突文档内的页面块与历史链接都映射到对应副本，删除祖先不遮住并发编辑', () => {
  const documents = text => workspace(page('parent', text, { blocks: [
    { id: 'link', kind: 'page', text, target: 'child' },
    { id: 'markdown', kind: 'markdown', text: '[child](motion-page:child)' },
    { id: 'sheet', kind: 'markdown', text: '', sheetData: { version: 1, align: [null],
      rows: [['motion-page:child'], [{ text: 'child', source: '[child](motion-page:child)', format: { bold: true } }]] } },
  ], versions: [{ id: 'history', capturedAt: '2026-12-13T00:00:00Z', title: 'history', blocks: [{ id: 'old-link', kind: 'page', text: '', target: 'child' }] }] }),
  page('child', 'child', { parentId: 'parent' }))
  const result = merge([documents('left'), documents('right')]).workspace
  const copy = result.pages.find(p => p.syncConflict?.pageId === 'parent')
  const childId = result.pages.find(p => p.parentId === copy.id).id
  assert.equal(copy.blocks[0].target, childId)
  assert.equal(copy.blocks[1].text, `[child](motion-page:${childId})`)
  assert.deepEqual(copy.blocks[2].sheetData.rows,
    [[`motion-page:${childId}`], [{ text: 'child', source: `[child](motion-page:${childId})`, format: { bold: true } }]])
  assert.equal(copy.versions[0].blocks[0].target, childId)
  const base = documents('base'), deletion = workspace(), edited = documents('base')
  edited.pages.find(p => p.id === 'child').blocks[0].text = 'edited child'
  const recovered = merge([deletion, edited], base).workspace
  const child = recovered.pages.find(p => !p.deleted && p.blocks[0]?.text === 'edited child')
  assert.ok(child)
  assert.ok(!child.parentId || recovered.pages.some(p => p.id === child.parentId && !p.deleted))
})

test('数据库被删除而记录正文有编辑时，恢复必要数据库及字段值', () => {
  const db = page('db', '', { database: { fields: [{ id: 'cost', name: '成本', kind: 'number' }], rows: [{ pageId: 'record', values: { cost: 123 } }], view: 'table' } })
  const row = page('record', 'old', { row: true, parentId: 'db' })
  const base = workspace(db, row), edited = workspace(db, { ...row, blocks: [{ id: 'record-block', kind: 'text', text: 'edited record' }] })
  const result = merge([workspace(), edited], base).workspace
  const saved = result.pages.find(p => !p.deleted && p.blocks[0]?.text === 'edited record')
  const container = result.pages.find(p => p.id === saved.parentId)
  assert.equal(container.database.fields[0].id, 'cost')
  assert.equal(container.database.rows.find(row => row.pageId === saved.id).values.cost, 123)
})

test('旧客户端没有祖先记录时保守保留不同正文，仍不生成冲突空间', async () => {
  const remote = remoteStore(), a = device(workspace(page('a', 'base'))), b = device(workspace(page('a', 'base')))
  const sync = (client, options) => syncSpaces(remote, client.repo, client.storage, 'legacy', options)
  await sync(a); await sync(b)
  a.edit(workspace(page('a', 'left'))); b.edit(workspace(page('a', 'right')))
  await Promise.all([sync(a), sync(b)])
  for (const [key, bytes] of remote.data) if (key.includes('/devices/')) {
    const head = JSON.parse(new TextDecoder().decode(bytes))
    delete head.ancestors
    remote.data.set(key, encode(head))
  }
  for (const client of [a, b]) {
    const ledger = JSON.parse(client.storage.getItem('motion-sync:legacy'))
    for (const head of Object.values(ledger.heads)) delete head.ancestors
    client.storage.setItem('motion-sync:legacy', JSON.stringify(ledger))
  }
  const result = await sync(b, { resolveConflicts: true })
  assert.equal(result.errors.length, 0)
  assert.equal(b.get().pages.length, 3)
  assert.deepEqual(new Set(b.get().pages.filter(p => p.id !== 'home').map(p => p.blocks[0].text)), new Set(['left', 'right']))
})
