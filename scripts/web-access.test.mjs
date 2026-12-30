import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { runInNewContext } from 'node:vm'

const { outputFiles } = await build({
  stdin: { contents: `export * from './frontend/src/platform/web/client'
    export { applyDelta } from './frontend/src/platform/desktop/webHost'`, resolveDir: process.cwd() },
  bundle: true, write: false, format: 'cjs', platform: 'browser', define: { 'import.meta.env': '{}' },
})

function fixture() {
  const page = id => ({ id, title: id, blocks: [], updatedAt: '2026-01-01' })
  const workspace = { version: 1, homeId: 'home', pages: [page('home'), page('other')], assets: {} }
  const module = { exports: {} }
  const requests = []
  const events = []
  runInNewContext(outputFiles[0].text, {
    module, TextEncoder, Event, navigator: { platform: 'MacIntel', languages: ['zh-CN'] }, window: { addEventListener() {}, dispatchEvent: event => events.push(event.type) },
    sessionStorage: { getItem: () => 'session' },
    fetch: async (url, options) => {
      const { id, version, delta } = JSON.parse(options.body)
      assert.equal(id, 'default')
      assert.equal(options.headers.Authorization, 'Bearer session')
      requests.push({ url, delta })
      if (!version) return Response.json({ version: 'first', workspace })
      if (version === 'first') return Response.json({ version: 'updated', workspace: {
        ...workspace, pages: [{ ...page('home'), title: '桌面编辑' }, page('other')],
      } })
      assert.equal(version, 'updated')
      return Response.json({ version: 'saved' })
    },
  })
  return { client: module.exports, workspace, requests, events }
}

test('网页只提交变化的页面，主机拒绝未知、重复和缺失的页面', () => {
  const { client, workspace } = fixture()
  const next = { ...workspace, pages: [workspace.pages[1], { ...workspace.pages[0], title: '修改' }] }
  const delta = client.changes(workspace, next)
  assert.equal(delta.pages.length, 1)
  assert.equal(delta.assets, undefined)
  const result = client.applyDelta(workspace, delta)
  assert.equal(result.pages[0], workspace.pages[1])
  assert.equal(result.pages[1].title, '修改')
  for (const ids of [['home', 'missing'], ['home', 'home'], ['other']]) {
    assert.throws(() => client.applyDelta(workspace, { ...delta, ids }))
  }
})

test('网页提交时遇到同页并发修改，按新版本重试且保留冲突副本', async () => {
  const { client, requests, events } = fixture()
  const workspace = await client.load('default')
  await client.save('default', { ...workspace, pages: [{ ...workspace.pages[0], title: '网页编辑' }, workspace.pages[1]] })
  assert.equal(requests.length, 3)
  assert.equal(requests[1].delta.pages.length, 1)
  const pages = requests[2].delta.pages
  assert.ok(pages.some(p => p.title === '桌面编辑'))
  assert.ok(pages.some(p => p.title === '网页编辑'))
  assert.ok(pages.some(p => p.syncConflict))
  assert.deepEqual(events, ['motion-web-conflict'])
})
