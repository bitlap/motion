import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: { contents: ['files/catalog', 'files/storage', 'workspace/navigation/page-tree', 'data/model', 'data/archive/archive']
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
const { createEmptyWorkspace, storeFile, insertFiles, changeFile, favoriteFiles, placeFiles, trashSelectedPages, canPlace, reference, sources, transferPages,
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
