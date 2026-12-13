import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: ['frontend/src/shared/data/storage.ts'], bundle: true, write: false, format: 'cjs', platform: 'browser',
  define: { 'import.meta.env.BASE_URL': '"/"', 'import.meta.env.VITE_MOTION_PLATFORM': '"ios"' },
  plugins: [{ name: 'native-storage', setup(build) {
    build.onResolve({ filter: /^@tauri-apps\/api\/core$/ }, () => ({ path: 'core', namespace: 'fixture' }))
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export class Resource{}; export class Channel{}; export const isTauri=()=>true; export const invoke=(command,args)=>globalThis.nativeInvoke(command,args)' }))
  } }],
})

function fixture({ id = 'conflict-default-copy', race = false } = {}) {
  const workspace = { version: 1, homeId: 'home', pages: [
    { id: 'home', title: '工作台', blocks: [{ id: 'body', kind: 'text', text: '需要保留或确认删除的内容' }] },
    { id: 'trashed', deleted: true, blocks: [] },
  ], assets: { attachment: { name: '附件.pdf' } } }
  let saved = JSON.stringify(workspace)
  let catalog = JSON.stringify({ activeId: id, spaces: [
    { id: 'default', name: '默认空间', syncId: 'default-sync' },
    { id, name: '默认空间（同步冲突）', syncId: 'conflict-sync' },
  ] })
  let deletes = 0
  const module = { exports: {} }
  runInNewContext(outputFiles[0].text, { module, exports: module.exports, TextEncoder, navigator: { platform: 'iPhone', languages: ['zh-CN'] },
    nativeInvoke: async (command, args) => {
      if (command === 'load_spaces') return catalog
      if (command === 'load_workspace') return saved
      if (command !== 'delete_project_space') throw Error(command)
      deletes++
      if (race) { saved = JSON.stringify({ ...workspace, pages: [...workspace.pages, { id: 'new-page', blocks: [] }] }); return false }
      assert.equal(args.previous, catalog)
      assert.equal(args.workspace, saved)
      catalog = args.contents
      saved = null
      return true
    },
  })
  return { remove: (expected, name = '默认空间（同步冲突）') => module.exports.deleteProjectSpace(id, expected, name), workspace,
    state: () => ({ catalog: JSON.parse(catalog), saved, deletes }) }
}

test('带工作台、内容、附件和回收站的冲突空间可整体删除，并回到默认空间', async () => {
  const app = fixture()
  await app.remove(app.workspace)
  const state = app.state()
  assert.equal(state.saved, null)
  assert.equal(state.catalog.activeId, 'default')
  assert.deepEqual(state.catalog.spaces.map(space => space.id), ['default'])
  assert.equal(state.catalog.removedSpaceIds, undefined)
  assert.equal(state.catalog.spaceDeletions['conflict-sync'].space.name, '默认空间（同步冲突）')
  assert.deepEqual(Object.keys(state.catalog.spaceDeletions['conflict-sync'].pages), ['home', 'trashed'])
  assert.equal(state.deletes, 1)
})

test('自建空间同样不要求先清空工作台', async () => {
  const app = fixture({ id: 'custom-space' })
  await app.remove(app.workspace)
  assert.equal(app.state().saved, null)
})

test('真正的默认空间仍保留为基础入口，名称相同的冲突副本不受此限制', async () => {
  const app = fixture({ id: 'default' })
  await assert.rejects(app.remove(app.workspace), /默认空间无法删除/)
  assert.equal(app.state().deletes, 0)
})

test('确认窗口中的名称已经过期时停止删除', async () => {
  const app = fixture()
  await assert.rejects(app.remove(app.workspace, '旧的空间名称'), /空间名称已变化/)
  assert.equal(app.state().deletes, 0)
})

test('快照已经改变时停止删除，保留所有资料', async () => {
  const app = fixture()
  await assert.rejects(app.remove({ ...app.workspace, pages: [] }), /其他窗口修改/)
  assert.notEqual(app.state().saved, null)
  assert.equal(app.state().deletes, 0)
})

test('提交时遇到并发新增内容，重试不能直接接受并删除新快照', async () => {
  const app = fixture({ race: true })
  await assert.rejects(app.remove(app.workspace), /其他窗口修改/)
  assert.equal(JSON.parse(app.state().saved).pages.at(-1).id, 'new-page')
  assert.equal(app.state().deletes, 1)
})
