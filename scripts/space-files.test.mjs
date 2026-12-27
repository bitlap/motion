import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: { contents: ['files/catalog', 'files/operations', 'files/drop', 'files/storage', 'workspace/navigation/page-tree', 'data/model', 'data/archive/archive']
    .map(path => `export * from './frontend/src/shared/${path}'`).join('\n'), resolveDir:process.cwd() },
  bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{ name:'in-memory-assets', setup(build) {
    build.onResolve({ filter: /data\/storage$|^\.\.\/storage$/ }, () => ({ path:'assets', namespace:'fixture' }))
    build.onLoad({ filter: /.*/, namespace:'fixture' }, () => ({ contents: `
      import {createHash} from 'node:crypto'
      const bytes = new Map()
      export const hashAsset = async data => createHash('sha256').update(data).digest('hex')
      export const writeAsset = async (id,data) => bytes.set(id,data)
      export const readAsset = async id => bytes.get(id)
      export const safeAssetId = id => /^[a-f0-9]{64}$/.test(id)
      export const blobBuffer = bytes => bytes.slice().buffer
      export const isDesktop = false
      export const chooseExportPath = () => {}, writeExport = () => {}
    ` }))
  } }],
})
const { duplicateFiles, forgetFiles, recordFiles, undoFiles, importDrop, createEmptyWorkspace, storeFile, insertFiles, changeFile, favoriteFiles, placeFiles, trashSelectedPages, canPlace, reference, sources, transferPages,
  readSnapshot, exportArchive, importArchive } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`)

test('旧空间、重名文件、目录移动、固定版本、跨空间引用和两种备份往返', async () => {
  const legacy = createEmptyWorkspace()
  const preserved = JSON.stringify(readSnapshot(JSON.stringify(legacy))) === JSON.stringify(legacy)
  const original = await storeFile(new File(['hello'], 'readme.txt'))
  const entry = { ...original.asset, id: original.id, path: ['A', 'B', 'readme.txt'] }
  let workspace = insertFiles(legacy, null, [entry,entry])
  const [home,a,b,f,g] = workspace.pages
  const cycle = canPlace(a.id,{parentId:b.id},workspace.pages,home.id)
  home.blocks = [reference(f, true), reference(f, false)]
  home.blocks[0].fileDisplay = 'name'
  home.blocks[1].fileDisplay = 'preview'
  const changed = await storeFile(new File(['updated'], f.title))
  workspace = changeFile(workspace, f, {title:'notes.txt'}, changed)
  const edited = workspace.pages[3]
  const next = transferPages(workspace, createEmptyWorkspace(), a.id, null)
  const archive = await exportArchive(workspace)
  const restored = await importArchive(new File([archive], 'Motion.zip'))
  const manifest = new TextEncoder().encode(JSON.stringify(workspace))
  const parts = ['MOTION01', new Uint32Array([manifest.length]),manifest]
  for (const id of Object.keys(workspace.assets).sort()) {
    const bytes = restored.assetFiles.get(id)
    parts.push(new BigUint64Array([BigInt(bytes.length)]),bytes)
  }
  const large = await importArchive(new File(parts, 'Motion.motion'))
  for (const backup of [restored, large]) {
    const refs = backup.snapshot.pages.find(p => p.id === home.id).blocks
    assert.deepEqual(refs.map(b => b.fileDisplay), ['name', 'preview'])
    assert.equal(refs[0].asset, original.id)
    assert.equal(refs[1].target, f.id)
  }
  const saved = []
  await large.restoreFiles(async id => saved.push(id))
  parts.at(-1)[0] ^= 1
  const bad = await importArchive(new File(parts, 'Motion.motion'))
  const failed = await bad.restoreFiles(async () => {}).then(() => false, () => true)
  assert.deepEqual({ preserved, cycle, duplicate:g.title, nested:f.parentId === b.id && b.parentId === a.id,
    fixed:next.source.assets[original.id]?.size, link:next.destination.pages.some(p=>p.id === home.blocks[1].target),
    history:edited.versions[0].blocks[0].asset === original.id, back:sources(workspace.pages).links.get(f.id).length,
    backup:restored.assetFiles.size, large:saved.length, failed },
    { preserved:true, cycle:false, duplicate:'readme (2).txt', nested:true, fixed:5, link:true, history:true, back:1, backup:2, large:2, failed:true })
})

test('超过单文件上限时不能读取一字节，畸形分片记录不能进入空间', async () => {
  await assert.rejects(storeFile({ size: 1024 ** 3 + 1 }), /1 GB/)
  const workspace = createEmptyWorkspace()
  workspace.assets['a'.repeat(64)] = { name:'a', type:'', size:8388609, parts:['../part'] }
  assert.throws(() => readSnapshot(JSON.stringify(workspace)), /分片/)
})

test('批量操作保留目录结构，同名、失效项和循环移动不会部分提交', () => {
  const entry = path => ({ path, id: path.at(-1).endsWith('.txt') ? 'h' : null, size: 1 })
  const w = insertFiles(createEmptyWorkspace(), null, [['A','child.txt'],['b.txt'],['C'],['D','B.txt']].map(entry))
  const [,a,child,b,c,d] = w.pages
  const ids = [child.id, a.id, b.id]
  const starred = favoriteFiles(w, ids, true)
  assert.deepEqual(starred.pages.filter(p => p.favorite && p.fileKind).map(p => p.id), [a.id,child.id,b.id])
  assert.equal(favoriteFiles(starred, ids, false).pages.some(p => p.fileKind && p.favorite), false)
  const moved = placeFiles(w, ids, c.id)
  assert.deepEqual(moved.pages.slice(1,4).map(p => p.parentId), [c.id,a.id,c.id])
  assert.throws(() => placeFiles(moved, [c.id], a.id), /无法移动/)
  assert.throws(() => placeFiles(w, ids, d.id), /同名/)
  assert.throws(() => trashSelectedPages(w, [...ids,'gone']), /重新选择/)
  assert.deepEqual(trashSelectedPages(w, ids).pages.filter(p => p.deleted).map(p => p.id), [a.id,b.id])
  const pair = transferPages(w, createEmptyWorkspace(), ids, null)
  assert.deepEqual(pair.destination.pages.slice(1).map(p => p.parentId), [null,a.id,null])
  assert.equal(pair.source.pages.some(p => ids.includes(p.id)), false)
  assert.ok(pair.source.assets.h && pair.destination.assets.h)
  assert.deepEqual(w.pages.slice(1,4).map(p => p.parentId), [null,a.id,null])
})

test('多选复制去除重复后代，保留同名目录及空目录，文件身份独立', () => {
  const original = insertFiles(createEmptyWorkspace(), null, [
    { path:['甲','A','empty'], id:null, size:0 },
    { path:['甲','A','note.txt'], id:'note', size:3 },
    { path:['乙','A','note.txt'], id:'other', size:4 },
  ])
  const [, , a, , f, , b] = original.pages
  const copies = duplicateFiles(original, [a.id, f.id, b.id], null).pages.slice(original.pages.length)
  assert.deepEqual(copies.map(p => p.title), ['A','A (2)','empty','note.txt','note.txt'])
  assert.equal(copies[3].parentId, copies[0].id)
  assert.equal(copies[4].parentId, copies[1].id)
  assert.notEqual(copies[3].id, f.id)
  assert.equal(copies[3].blocks[0].asset, 'note')
})

test('撤销批量移动、回收和改名保留后续编辑，命名冲突整批拒绝', async () => {
  let w = insertFiles(createEmptyWorkspace(), null, [
    { path:['A','a.txt'], id:'note', size:3 }, { path:['B','b.txt'], id:'other', size:4 },
  ])
  const commit = async fn => { w = fn(w) }
  const [, a, f, b, g] = w.pages
  const ids = [f.id, g.id]
  await recordFiles(commit, w => changeFile(w, f, { title:'new.txt' }))
  await recordFiles(commit, w => placeFiles(w, ids, null))
  await recordFiles(commit, w => trashSelectedPages(w, ids))
  await undoFiles(commit)
  assert.ok(w.pages.every(p => !p.deleted))
  await undoFiles(commit)
  assert.deepEqual([w.pages[2].parentId,w.pages[4].parentId], [a.id,b.id])
  w = changeFile(w, f, { favorite:true }, { id:'edited', asset:{ name:'new.txt',size:5,type:'text/plain' } })
  await undoFiles(commit)
  assert.deepEqual([w.pages[2].blocks[0].text,w.pages[2].blocks[0].asset,w.pages[2].favorite],['a.txt','edited',true])
  await undoFiles(commit, true)
  assert.equal(w.pages[2].title,'new.txt')
  w = insertFiles(w,null,[{ path:['b.txt'],id:'collision',size:1 }])
  await assert.rejects(undoFiles(commit,true), /已存在同名/)
  assert.equal(w.pages[2].parentId,a.id)
  forgetFiles(commit, new Set([g.id]))
  await undoFiles(commit, true)
  assert.equal(w.pages[2].parentId,a.id)
  await undoFiles(commit)
  assert.equal(w.pages[2].title,'a.txt')
})

test('拖入目录读取所有批次、保留空目录，读取失败不提交半棵树', async () => {
  const dir = (name, ...batches) => ({ name, isDirectory:true, createReader:() => ({
    readEntries:resolve => resolve(batches.shift() ?? []),
  }) })
  const file = { name:'a.txt',isFile:true,file:resolve => resolve(new File(['abc'],'a.txt')) }
  const entries = await importDrop([dir('A',[dir('empty')],[dir('B',[file])])], () => {})
  assert.deepEqual(entries.map(e => e.path.join('/')), ['A','A/empty','A/B','A/B/a.txt'])
  assert.equal(entries.at(-1).size, 3)
  await assert.rejects(importDrop([dir('A',[file],[null])], () => {}), /文件记录无效/)
})
