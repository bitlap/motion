import { sha256 } from '@noble/hashes/sha2.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const encode = value => new TextEncoder().encode(JSON.stringify(value))
const clone = value => JSON.parse(JSON.stringify(value))
const { outputFiles } = await build({
  stdin: { contents: "export * from './frontend/src/shared/sync/deletions'; export * from './frontend/src/shared/sync/recover-deleted-space'; export * from './frontend/src/shared/sync/merge-documents'; export * from './frontend/src/shared/sync/sync-spaces'", resolveDir: process.cwd() },
  bundle: true, write: false, format: 'cjs', platform: 'node',
  plugins: [{ name: 'memory-sync', setup(build) {
    // 在宿主执行原同一实现，避免 VM 对 8 MiB 分片的逐字节跨上下文访问。
    build.onResolve({ filter: /^@noble\/hashes\/sha2\.js$/ }, ({ path }) => ({ path, namespace: 'sha' }))
    build.onLoad({ filter: /.*/, namespace: 'sha' }, () => ({ contents: 'export const sha256=mock.sha256' }))
    build.onResolve({ filter: /^\.\.\/(i18n|data\/(archive\/archive|model|storage))$/ }, ({ path }) => ({ path, namespace: 'fixture' }))
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents:
      path.endsWith('i18n') ? 'export const translate=s=>s' :
      path.endsWith('archive') ? 'export const readSnapshot=JSON.parse' :
      path.endsWith('model') ? 'export const createEmptyWorkspace=()=>({version:1,homeId:"new-home",assets:{},pages:[{id:"new-home",title:"Home",parentId:null,icon:"home",favorite:false,updatedAt:"2000-01-01T00:00:00.000Z",blocks:[]}]}), defaultSpaceId="default", isDefaultSpaceName=s=>["默认空间","Default space"].includes(s), key=mock.randomUUID' :
      'export const hashAsset=async b=>mock.hash(b), safeAssetId=s=>/^[a-f0-9]{64}$/.test(s), readAsset=async id=>mock.assets.get(id), writeAsset=async(id,bytes)=>{mock.assets.set(id,bytes)}',
    }))
  } }],
})
const module = { exports: {} }
const mock = { sha256, hash, randomUUID, assets: new Map() }
runInNewContext(outputFiles[0].text, { module, exports: module.exports, mock, TextEncoder, TextDecoder, Uint8Array })
const { mergeDocuments, syncSpaces, pageFingerprint, deletedWorkspacePages, recoverDeletedSpace, changedAfterDeletion } = module.exports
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
  const events = []
  assert.equal((await sync(b,{observe:event=>events.push(event)})).conflicts.length, 1)
  assert.deepEqual(clone(events.find(event=>event.kind==='conflict').ids),['a'])
  assert.ok(!events.some(event=>event.kind==='saved'))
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

test('永久删除标记在没有共同基线时也阻止旧文档复活，只有真正不同的编辑产生副本', () => {
  const original = page('a', 'old')
  const deleted = { ...workspace(), purgedPages: { a: [pageFingerprint(original)] } }
  assert.equal(merge([deleted, workspace(original)]).workspace.pages.some(p => p.id === 'a'), false)
  const edited = workspace(page('a', 'new'))
  const result = merge([deleted, edited, edited])
  assert.equal(result.workspace.pages.some(p => p.id === 'a'), false)
  assert.equal(result.workspace.pages.filter(p => p.syncConflict?.pageId === 'a').length, 1)
  const again = merge([result.workspace, edited])
  assert.equal(again.workspace.pages.length, result.workspace.pages.length)
  assert.deepEqual(again.workspace.purgedPages, result.workspace.purgedPages)
})

test('空间恢复保留数据库祖先、字段、记录及链接，重复恢复不覆盖已编辑或永久删除的副本', () => {
  const db = page('db', '', { database: { fields: [{ id: 'field', name: '状态', kind: 'text' }], rows: [{ pageId: 'row', values: { field: 'done' } }], view: 'table' } })
  const row = page('row', 'old', { parentId: 'db', row: true })
  const before = workspace(db, row)
  const deletion = { space: { id: 'custom', name: 'custom' }, pages: deletedWorkspacePages(before) }
  const after = clone(before)
  after.pages.find(p => p.id === 'row').blocks[0].text = 'motion-page:db'
  after.pages.find(p => p.id === 'row').blocks[0].sheetData = { version: 1, align: [null], rows: [['motion-page:db'], [{ text: 'motion-page:db', source: '[db](motion-page:db)' }]] }
  const selected = changedAfterDeletion(after, deletion)
  assert.equal(selected.pages.length, 2)
  const first = clone(recoverDeletedSpace(workspace(), [selected], 'custom'))
  const restoredDb = first.pages.find(p => p.database)
  const restoredRow = first.pages.find(p => p.row)
  assert.equal(restoredDb.database.rows[0].pageId, restoredRow.id)
  assert.equal(restoredRow.parentId, restoredDb.id)
  assert.equal(restoredRow.blocks[0].text, `motion-page:${restoredDb.id}`)
  assert.equal(restoredRow.blocks[0].sheetData.rows[0][0], `motion-page:${restoredDb.id}`)
  assert.equal(restoredRow.blocks[0].sheetData.rows[1][0].source, `[db](motion-page:${restoredDb.id})`)
  restoredRow.blocks[0].text = 'edited after recovery'
  assert.deepEqual(clone(recoverDeletedSpace(first, [selected], 'custom')), first)
  const purged = { ...first, pages: first.pages.filter(p => p.id !== restoredRow.id), purgedPages: { [restoredRow.id]: [pageFingerprint(restoredRow)] } }
  assert.deepEqual(clone(recoverDeletedSpace(purged, [selected], 'custom')), purged)
})

function multiDevice(initial, { legacyRemoved = false, aliasDefault = false } = {}) {
  const custom = { id: 'custom', name: 'Custom' }, defaultSpace = { id: 'default', syncId: aliasDefault ? 'custom' : 'default-sync', name: 'Default space' }
  let catalog = { activeId: 'default', spaces: [defaultSpace, ...(initial && !aliasDefault ? [custom] : [])], ...(legacyRemoved ? { removedSpaceIds: ['custom'] } : {}) }
  const workspaces = new Map([['default', aliasDefault ? clone(initial) : workspace()], ...(initial && !aliasDefault ? [['custom', clone(initial)]] : [])])
  const client = { storage: storage(), removed: 0, failRemove: false, failApply: false,
    repo: {
      catalog: async () => clone(catalog),
      load: async id => clone(workspaces.get(id)),
      apply: async (space, next, expected) => {
        if (client.failApply) throw Error('模拟恢复保存失败')
        if (expected) assert.deepEqual(clone(expected.workspace), workspaces.get(space.id))
        workspaces.set(space.id, clone(next))
        if (!catalog.spaces.some(item => item.id === space.id)) catalog.spaces.push(space)
      },
      rememberDeletion: async (identity, marker) => { catalog.spaceDeletions = { ...catalog.spaceDeletions, [identity]: clone(marker) } },
      remove: async (space, expected, marker, replacement) => {
        if (client.failRemove) throw Error('模拟删除并发失败')
        assert.deepEqual(clone(expected), workspaces.get(space.id))
        client.removed++
        if (space.id === 'default') {
          catalog.spaces = catalog.spaces.map(item => item.id === 'default' ? { ...item, syncId: 'renewed-default' } : item)
          workspaces.set('default', clone(replacement ?? workspace()))
          return
        }
        catalog.spaces = catalog.spaces.filter(item => item.id !== space.id)
        workspaces.delete(space.id)
        catalog.spaceDeletions = { ...catalog.spaceDeletions, [space.syncId ?? space.id]: clone(marker) }
      },
    },
    deleteLocal: () => {
      catalog.spaceDeletions = { custom: { space: custom, pages: clone(deletedWorkspacePages(workspaces.get('custom'))) } }
      catalog.spaces = catalog.spaces.filter(space => space.id !== 'custom'); workspaces.delete('custom')
    },
    get: (id = 'custom') => clone(workspaces.get(id)),
    has: (id = 'custom') => workspaces.has(id),
    edit: next => workspaces.set('custom', clone(next)),
    catalog: () => clone(catalog),
  }
  return client
}

test('完整同步：离线删空间，上传失败可重试，其他设备及新设备不重新下载', async () => {
  const initial = workspace(page('a', 'old')), remote = remoteStore()
  const a = multiDevice(initial), b = multiDevice(initial)
  const sync = client => syncSpaces(remote, client.repo, client.storage, 'space-delete')
  await sync(a); await sync(b)
  a.deleteLocal()
  const put = remote.put
  remote.put = async () => { throw Error('模拟上传失败') }
  assert.equal((await sync(a)).errors.length, 1)
  assert.ok(a.catalog().spaceDeletions.custom)
  remote.put = put
  assert.equal((await sync(a)).errors.length, 0)
  assert.equal((await sync(b)).errors.length, 0)
  assert.equal(b.has(), false)
  assert.equal(b.get('default').pages.length, 1)
  const fresh = multiDevice()
  assert.equal((await sync(fresh)).errors.length, 0)
  assert.equal(fresh.has(), false)
  assert.ok(fresh.catalog().spaceDeletions.custom)
  await sync(b)
  assert.equal(b.removed, 1)
  const heads = [...remote.data.entries()].filter(([key]) => key.startsWith('custom/devices/')).map(([, bytes]) => JSON.parse(new TextDecoder().decode(bytes)))
  assert.ok(heads.some(head => head.version === 2 && head.deleted))
})

test('完整同步：空间删除与本地、远端编辑冲突，先恢复文档，重试不重复恢复', async () => {
  const initial = workspace(page('a', 'old')), remote = remoteStore()
  const a = multiDevice(initial), b = multiDevice(initial), c = multiDevice(initial)
  const sync = client => syncSpaces(remote, client.repo, client.storage, 'space-conflict')
  await sync(a); await sync(b); await sync(c)
  a.deleteLocal(); await sync(a)
  b.edit(workspace(page('a', 'offline edits')))
  b.failApply = true
  assert.equal((await sync(b)).errors.length, 1)
  assert.equal(b.has(), true, '恢复保存失败不能删除原文档')
  b.failApply = false; b.failRemove = true
  assert.equal((await sync(b)).errors.length, 1)
  const count = b.get('default').pages.length
  assert.ok(b.get('default').pages.some(page => page.blocks.some(block => block.text === 'offline edits')))
  b.failRemove = false
  const result = await sync(b)
  assert.equal(result.errors.length, 0)
  assert.deepEqual(clone(result.recovered), ['Custom'])
  assert.equal(b.has(), false)
  assert.equal(b.get('default').pages.length, count)
  await sync(c)
  assert.equal(c.has(), false)
  assert.ok(c.get('default').pages.some(page => page.blocks.some(block => block.text === 'offline edits')))
})

test('旧版本的仅本机忽略记录不会上传为全设备删除', async () => {
  const remote = remoteStore(), a = multiDevice(workspace(page('a', 'old')))
  await syncSpaces(remote, a.repo, a.storage, 'legacy')
  const old = multiDevice(undefined, { legacyRemoved: true })
  assert.equal((await syncSpaces(remote, old.repo, old.storage, 'legacy')).errors.length, 0)
  assert.equal(old.has(), false)
  assert.equal(old.catalog().spaceDeletions, undefined)
  assert.ok([...remote.data.values()].every(bytes => !JSON.parse(new TextDecoder().decode(bytes)).deleted))
})

test('完整同步：永久删除传播到离线设备，新的并发编辑保留副本，删除标记继续传播', async () => {
  const original = page('a', 'old'), initial = workspace(original), remote = remoteStore()
  const a = device(initial), b = device(initial)
  const sync = (client, options) => syncSpaces(remote, client.repo, client.storage, 'page-delete', options)
  await sync(a); await sync(b)
  a.edit({ ...workspace(), purgedPages: { a: [pageFingerprint(original)] } })
  await sync(a)
  b.edit(workspace(page('a', 'offline edit')))
  assert.equal((await sync(b)).conflicts.length, 1)
  const resolved = await sync(b, { resolveConflicts: true })
  assert.equal(resolved.errors.length, 0)
  assert.equal(b.get().pages.some(page => page.id === 'a'), false)
  assert.equal(b.get().pages.filter(page => page.syncConflict?.pageId === 'a').length, 1)
  assert.ok(b.get().purgedPages.a)
  assert.equal((await sync(a)).errors.length, 0)
  assert.deepEqual(a.get(), b.get())
  const fresh = device(initial)
  assert.equal((await sync(fresh, { resolveConflicts: true })).errors.length, 0)
  assert.equal(fresh.get().pages.some(page => page.id === 'a'), false)
})

test('默认空间候选已被删除时，新设备不会采用该同步身份', async () => {
  const remote = remoteStore(), a = multiDevice(workspace(page('a', 'old')))
  await syncSpaces(remote, a.repo, a.storage, 'default-protection')
  for (const [path, bytes] of remote.data) if (path.startsWith('custom/devices/')) {
    const head = JSON.parse(new TextDecoder().decode(bytes))
    head.originDefault = true
    remote.data.set(path, encode(head))
  }
  a.deleteLocal()
  const result = await syncSpaces(remote, a.repo, a.storage, 'default-protection')
  assert.equal(result.errors.length, 0)
  const fresh = multiDevice()
  assert.equal((await syncSpaces(remote, fresh.repo, fresh.storage, 'default-protection')).errors.length, 0)
  assert.equal(fresh.has(), false)
  assert.equal(fresh.catalog().spaces.find(space => space.id === 'default').syncId, 'default-sync')
})

test('远端删除的身份对应本机默认入口时，保留默认空间、换用新身份并上传恢复文档', async () => {
  const initial = workspace(page('a', 'old')), remote = remoteStore()
  const a = multiDevice(initial), b = multiDevice(initial, { aliasDefault: true })
  const sync = client => syncSpaces(remote, client.repo, client.storage, 'default-identity')
  await sync(a); await sync(b)
  const edited = workspace(page('a', 'unsynced default edit'))
  await b.repo.apply(b.catalog().spaces[0], edited, { workspace: b.get('default') })
  a.deleteLocal(); await sync(a)
  const result = await sync(b)
  assert.equal(result.errors.length, 0)
  assert.equal(b.catalog().spaces.filter(space => space.id === 'default').length, 1)
  assert.equal(b.catalog().spaces[0].id, 'default')
  assert.equal(b.catalog().spaces[0].syncId, 'renewed-default')
  assert.ok(b.get('default').pages.some(page => page.blocks.some(block => block.text === 'unsynced default edit')))
  assert.ok(remote.data.has('renewed-default/devices/' + JSON.parse(b.storage.getItem('motion-sync:default-identity')).device + '.json'))
  await sync(b)
  assert.equal(b.removed, 1)
})

test('空间删除上传前远端已有新编辑，本轮恢复并上传到默认空间，新设备可见', async () => {
  const initial = workspace(page('a', 'old')), remote = remoteStore()
  const a = multiDevice(initial), b = multiDevice(initial)
  const sync = client => syncSpaces(remote, client.repo, client.storage, 'remote-edit')
  await sync(a); await sync(b)
  a.deleteLocal()
  b.edit(workspace(page('a', 'remote edits before deletion upload')))
  await sync(b)
  const result = await sync(a)
  assert.equal(result.errors.length, 0)
  assert.equal(a.has(), false)
  assert.ok(a.get('default').pages.some(page => page.blocks.some(block => block.text === 'remote edits before deletion upload')))
  const fresh = multiDevice()
  assert.equal((await sync(fresh)).errors.length, 0)
  assert.equal(fresh.has(), false)
  assert.ok(fresh.get('default').pages.some(page => page.blocks.some(block => block.text === 'remote edits before deletion upload')))
})

test('多个设备同时删除不同版本和名称时，删除指纹并集及元数据稳定收敛', async () => {
  const initial = workspace(page('a', 'old')), remote = remoteStore()
  const a = multiDevice(initial), b = multiDevice(initial)
  const sync = client => syncSpaces(remote, client.repo, client.storage, 'concurrent-delete')
  await sync(a); await sync(b)
  a.deleteLocal()
  b.edit(workspace(page('a', 'new version knowingly deleted')))
  b.deleteLocal()
  const marker = b.catalog().spaceDeletions.custom
  await b.repo.rememberDeletion('custom', { ...marker, space: { ...marker.space, name: 'Renamed' } })
  await sync(a); await sync(b); await sync(a)
  const settledA = await sync(a), settledB = await sync(b)
  assert.equal(settledA.errors.length, 0)
  assert.equal(settledB.errors.length, 0)
  assert.equal(settledA.uploaded, 0)
  assert.equal(settledB.uploaded, 0)
  assert.deepEqual(a.catalog().spaceDeletions.custom, b.catalog().spaceDeletions.custom)
  assert.equal(a.catalog().spaceDeletions.custom.pages.a.length, 2)
  assert.equal(a.get('default').pages.length, 1)
})

test('同步文档不会上传本机扩展配置、节假日缓存和剪贴板历史', async () => {
  const remote = remoteStore(), client = device(workspace(page('a', '正文测试')))
  for (const key of ['extensions/calendar/settings.json', 'extensions/calendar/holidays/CN-2030.json', 'extensions/clipboard/history.sqlite3']) {
    client.storage.setItem(key, 'private-extension-data')
  }
  assert.equal((await syncSpaces(remote, client.repo, client.storage, 'target')).errors.length, 0)
  const objects = [...remote.data].map(([key, bytes]) => key + new TextDecoder().decode(bytes)).join('\n')
  assert.match(objects, /正文测试/)
  assert.doesNotMatch(objects, /private-extension-data|extensions\/(calendar|clipboard)|history\.sqlite3/)
})

test('空间文件断点续传：中断不发布，重试只传缺片，损坏不替换本机资料', async () => {
  const remote = remoteStore(), a = device(workspace()), b = device(workspace())
  const sync = client => syncSpaces(remote, client.repo, client.storage, 'files')
  await sync(a)
  await sync(b)
  const first = new Uint8Array(8388608).fill(42), last = encode('end')
  const parts = [hash(first), hash(last)]
  const id = hash(Buffer.concat([first, last]))
  const next = workspace(page('f', '', { fileKind: 'file', blocks: [{ id: 'b', kind: 'file', asset: id, text: '' }] }))
  next.assets[id] = { name: 'f', type: '', size: first.length + last.length, parts }
  a.edit(next)
  mock.assets.set(parts[0], first)
  mock.assets.set(parts[1], last)
  const uploaded = [], put = remote.put
  remote.put = async (key, data) => {
    if (key.endsWith(parts[1])) throw new Error('offline')
    uploaded.push(key)
    await put(key, data)
  }
  assert.equal((await sync(a)).errors.length, 1)
  assert.deepEqual(uploaded, ['assets/' + parts[0]])
  remote.put = async (key, data) => { uploaded.push(key); await put(key, data) }
  assert.equal((await sync(a)).errors.length, 0)
  assert.deepEqual(uploaded.filter(k => k.startsWith('assets/')), parts.map(p => 'assets/' + p))
  assert.ok((await remote.listHeads()).some(k => JSON.parse(new TextDecoder().decode(remote.data.get(k))).version === 3))
  mock.assets.clear()
  const get = remote.get
  remote.get = async key => key.endsWith(parts[1]) ? encode('bad') : get(key)
  assert.equal((await sync(b)).errors.length, 1)
  assert.deepEqual(b.get(), workspace())
  assert.ok(mock.assets.has(parts[0]))
  const downloaded = []
  remote.get = async key => { if (key.startsWith('assets/')) downloaded.push(key); return get(key) }
  assert.equal((await sync(b)).errors.length, 0)
  assert.deepEqual(downloaded, ['assets/' + parts[1]])
  assert.deepEqual(b.get(), next)
})

test('并发互移文件夹不会形成不可访问的环', () => {
  const folders = (a, b) => workspace(...['a', 'b'].map((id, i) =>
    page(id, '', { fileKind: 'folder', blocks: [], parentId: i ? b : a })))
  const base = folders(null, null), left = folders('b', null), right = folders(null, 'a')
  const result = merge([left, right], base)
  assert.deepEqual(result, merge([right, left], base))
  assert.equal(result.workspace.pages.filter(p => p.fileKind && !p.parentId).length, 1)
})

test('按需下载只取清单，改回全部下载后无须再编辑文档即可补齐，重复片只上传一次', async () => {
  const remote = remoteStore(), a = device(workspace()), b = device(workspace())
  const sync = client => syncSpaces(remote, client.repo, client.storage, 'lazy')
  await sync(a)
  await sync(b)
  const bytes = new Uint8Array(8388608).fill(7)
  const id = hash(Buffer.concat([bytes, bytes, bytes])), part = hash(bytes)
  const next = workspace(page('f', 'file', { fileKind: 'file', blocks: [{ id: 'b', kind: 'file', asset: id, text: '' }] }))
  next.assets[id] = { name: 'f.bin', type: '', size: bytes.length * 3, parts: [part, part, part] }
  mock.assets.set(part, bytes)
  a.edit(next)
  let uploads = 0
  const put = remote.put
  remote.put = async (key, bytes) => { if (key.startsWith('assets/')) uploads++; await put(key, bytes) }
  await sync(a)
  assert.equal(uploads, 1)
  mock.assets.clear()
  b.storage.setItem('motion-files-mode:lazy', 'on-demand')
  assert.equal((await sync(b)).errors.length, 0)
  assert.deepEqual(b.get(), next)
  assert.equal(mock.assets.size, 0)
  b.storage.setItem('motion-files-mode:lazy', 'all')
  assert.equal((await sync(b)).errors.length, 0)
  assert.equal(hash(mock.assets.get(part)), part)
})

test('暂停后不发布未完成快照，恢复及管理面板异常均不改变旧协议', async () => {
  const remote=remoteStore(),client=device(workspace(page('doc','old')))
  const run=opts=>syncSpaces(remote,client.repo,client.storage,'existing',opts)
  const controller=new AbortController()
  const events=[]
  const put=remote.put
  remote.put=async(path,value)=>{
    await put(path,value)
    if(path.includes('/workspaces/')) controller.abort()
  }
  await assert.rejects(run({signal:controller.signal,observe:e=>events.push(e)}),/暂停/)
  assert.equal((await remote.listHeads()).length,0)
  assert.ok(!events.some(e=>e.kind==='saved'))
  assert.equal((await run({observe(){throw new Error('view unavailable')}})).uploaded,1)
  const [path]=await remote.listHeads()
  assert.equal(JSON.parse(new TextDecoder().decode(remote.data.get(path))).version,1)
  assert.equal((await run()).uploaded,0)
})

test('文档待办和独立任务通过已有空间协议双设备同步，双方分别编辑后合并', async () => {
  const remote = remoteStore()
  const a = device(workspace()), b = device(workspace())
  const sync = async client => assert.equal((await syncSpaces(remote, client.repo, client.storage, 'tasks')).errors.length, 0)
  await sync(a); await sync(b)
  const todo = { id: 'block', kind: 'todo', text: '发布', task: { listId: 'list', tags: ['开发'], due: '2027-01-02' } }
  const folder = page('folder', '', { taskRecord: 'folder', blocks: [] })
  const list = page('list', '', { taskRecord: 'list', parentId: folder.id, listColor: 'blue', listRank: 1, blocks: [] })
  a.edit(workspace(folder, list, page('task', '发布', { taskRecord: 'item', blocks: [todo] }), page('doc','记录',{blocks:[todo]})))
  await sync(a); await sync(b)
  const first = a.get(), second = b.get()
  first.pages.find(p=>p.id==='doc').blocks[0].checked=true
  second.pages.find(p=>p.id==='task').blocks[0].task.priority='high'
  a.edit(first); b.edit(second)
  await sync(a); await sync(b); await sync(a)
  for (const client of [a,b]) {
    const rows=client.get().pages
    assert.equal(rows.find(p=>p.id==='doc').blocks[0].checked,true)
    assert.equal(rows.find(p=>p.taskRecord==='item').blocks[0].task.priority,'high')
    assert.equal(rows.find(p=>p.taskRecord==='list').parentId,folder.id)
    assert.equal(rows.find(p=>p.taskRecord==='folder').parentId,null)
    assert.equal(rows.find(p=>p.id==='doc').blocks[0].task.listId,list.id)
    assert.equal(rows.length,5)
  }
})

test('同页修改不同块自动合并，删除对编辑和结构歧义保留冲突',()=>{
  const doc=(...blocks)=>workspace(page('doc','',{blocks:blocks.map(([id,text])=>({kind:'text',id,text}))}))
  const base=doc(['a','1'],['b','2'])
  const a=doc(['a','左'],['b','2']), b=doc(['a','1'],['b','右'])
  const merged=merge([a,b],base)
  assert.equal(merged.conflicts,0)
  assert.deepEqual(merged.workspace.pages.find(p=>p.id==='doc').blocks.map(b=>b.text),['左','右'])
  assert.deepEqual(merge([b,a],base),merged)
  assert.equal(merge([doc(['b','2']),a],base).conflicts,1)
  assert.equal(merge([doc(['b','2']),doc(['a','1'])],base).conflicts,1)
  assert.equal(merge([a,b]).conflicts,1)
})

test('在同步管理选择云端版本后两台设备收敛，另一版留在历史，过期选择不覆盖后续编辑',async()=>{
  const remote=remoteStore(),initial=workspace(page('a','初始'))
  const a=device(initial),b=device(initial)
  const sync=(client,options)=>syncSpaces(remote,client.repo,client.storage,'target',options)
  await sync(a);await sync(b)
  a.edit(workspace(page('a','云端')))
  b.edit(workspace(page('a','本机')))
  await sync(a)
  let conflict
  await sync(b,{observe:event=>{if(event.kind==='conflict')conflict=event}})
  const key=module.exports.decisionKey(conflict.identity,conflict.branches.map(w=>w.pages.find(p=>p.id==='a')))
  const decisions=new Map([[key,1]])
  const stale=mergeDocuments([workspace(page('a','新内容')),a.get()],initial,undefined,{identity:conflict.identity,decisions})
  assert.equal(stale.conflicts,1)
  const result=await sync(b,{decisions,resolveConflicts:true})
  assert.equal(result.errors.length,0)
  const chosen=b.get().pages.find(p=>p.id==='a')
  assert.equal(chosen.blocks[0].text,'云端')
  assert.equal(chosen.versions[0].blocks[0].text,'本机')
  assert.equal(b.get().pages.length,2)
  await sync(a)
  assert.deepEqual(a.get(),b.get())
})
