import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { runInNewContext } from 'node:vm'

const { outputFiles } = await build({
  stdin: { contents: `export * from './frontend/src/platform/web/client'
    export {projectSession} from './frontend/src/shared/workspace/spaces/spaces'
    export {pendingEdit, recoverEdit} from './frontend/src/platform/web/drafts'
    export { applyDelta, webVersions } from './frontend/src/platform/desktop/webHost'`, resolveDir: process.cwd() },
  bundle: true, write: false, format: 'cjs', platform: 'browser', define: { 'import.meta.env': '{}' },
})

function fixture() {
  const page = id => ({ id, title: id, blocks: [], updatedAt: '2026-01-01' })
  const workspace = { version: 1, homeId: 'home', pages: [page('home'), page('other')], assets: {} }
  const module = { exports: {} }
  const requests = []
  const events = []
  runInNewContext(outputFiles[0].text, {
    module, TextEncoder, Event, crypto:globalThis.crypto, navigator: { platform: 'MacIntel', languages: ['zh-CN'] }, window: { addEventListener() {}, dispatchEvent: event => events.push(event.type) },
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

test('主机只回传变化的页，保留未变引用，跨空间或淘汰后按需返回快照', () => {
  const {client,workspace}=fixture()
  const versions=client.webVersions()
  const first=versions.read('s',workspace)
  assert.equal(versions.read('s',workspace,first.version),null)
  const next={...workspace,pages:[workspace.pages[0],{...workspace.pages[1],title:'变化'}]}
  const reply=versions.read('s',next,first.version)
  assert.equal(reply.delta.pages.length,1)
  assert.equal(reply.delta.ids,undefined)
  assert.equal(client.applyDelta(workspace,reply.delta).pages[0],workspace.pages[0])
  assert.equal(versions.read('other',{...next},first.version).workspace.pages.length,2)
  for(let i=0;i<9;i++) versions.read('s',{...next})
  assert.equal(versions.read('s',next,first.version).workspace,next)
})

test('标签页草稿按原基线恢复，保留断线时的主机新增页和同页并发版本',()=>{
  const {client,workspace}=fixture()
  const rename=title=>({...workspace,pages:[{...workspace.pages[0],title},workspace.pages[1]]})
  const edit=client.pendingEdit('v1',workspace,client.changes(workspace,rename('网页')))
  assert.equal(edit.before.length,1)
  assert.equal(client.recoverEdit(workspace,'v1',edit).workspace.pages[0].title,'网页')
  const remote=rename('主机')
  remote.pages.push({...workspace.pages[1],id:'new',title:'新增'})
  const restored=client.recoverEdit(remote,'v2',edit)
  assert.equal(restored.conflicts,1)
  assert.deepEqual(new Set(restored.workspace.pages.map(p=>p.title)),new Set(['网页','主机','other','新增']))
})

test('断线后没有新的键入也会补交最新内容，成功后移除标签页草稿',async()=>{
  const module={exports:{}}, data=new Map([['motion-web-session','test']])
  const sessionStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}
  const workspace=fixture().workspace
  let online=false,writes=0
  runInNewContext(outputFiles[0].text,{
    module,sessionStorage,Event,TextEncoder,AbortController,performance,setTimeout,clearTimeout,
    document:{querySelector:q=>q.includes('motion-hosted')?{}:null},
    navigator:{platform:'MacIntel',languages:['zh-CN']},window:{addEventListener(){},dispatchEvent(){}},
    fetch:async(url,{body,signal})=>{
      if(url==='/api/save'){
        writes++
        if(!online) throw TypeError('offline')
        assert.equal(JSON.parse(body).delta.pages[0].title,'编辑')
        return Response.json({version:'v2'})
      }
      if(url==='/api/watch') return body ? new Promise(resolve=>signal.addEventListener('abort',()=>resolve(new Response('2')))) : new Response('2')
      if(url==='/api/catalog') return Response.json({spaces:[{id:'s'}],activeId:'s'})
      if(url==='/api/read') return Response.json(JSON.parse(body).version?null:{version:'v1',workspace})
      throw Error(url)
    },
  })
  const client=module.exports
  const session=client.projectSession('s',await client.load('s'))
  const save=session.commit(w=>({...w,pages:[{...w.pages[0],title:'编辑'},w.pages[1]]}))
  await assert.rejects(session.flush(),/offline/)
  await assert.rejects(save,/offline/)
  assert.ok(data.has('motion-web-draft:space:s'))
  online=true
  const stop=client.watch(new Map([['s',session]]),()=>{})
  try {
    for(let i=0;i<100 && session.snapshot().saveStatus!=='saved';i++) await new Promise(r=>setTimeout(r,10))
    assert.equal(session.snapshot().saveStatus,'saved')
    assert.equal(writes,2)
    assert.equal(data.size,1)
  } finally {stop()}
})

test('网页刷新时保留正在排队的输入，上一批确认不会清掉新草稿',async()=>{
  const module={exports:{}}, data=new Map([['motion-web-session','test']])
  const sessionStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}
  const workspace=fixture().workspace
  const key='motion-web-draft:space:s'
  let hide, confirm=false, reply
  runInNewContext(outputFiles[0].text,{
    module,sessionStorage,Event,TextEncoder,AbortController,performance,setTimeout,clearTimeout,
    document:{querySelector:q=>q.includes('motion-hosted')?{}:null},
    navigator:{platform:'MacIntel',languages:['zh-CN']},
    window:{addEventListener:(name,f)=>{if(name==='pagehide')hide=f},dispatchEvent(){},confirm(){confirm=true;return false}},
    fetch:async url=>{
      if(url==='/api/read') return Response.json({version:'v1',workspace})
      if(url==='/api/watch') return new Promise(()=>{})
      if(url==='/api/save') return new Promise(resolve=>{reply=()=>resolve(Response.json({version:'v2'}))})
      throw Error(url)
    },
  })
  const client=module.exports
  const session=client.projectSession('s',await client.load('s'))
  const stop=client.watch(new Map([['s',session]]),()=>{})
  const edit=title=>session.commit(w=>({...w,pages:[{...w.pages[0],title},w.pages[1]]}))
  const first=edit('上次')
  const flush=session.flush()
  const last=edit('最新')
  hide()
  assert.equal(JSON.parse(data.get(key)).delta.pages[0].title,'最新')
  client.disconnect()
  assert.equal(confirm,true)
  reply()
  await first
  assert.equal(JSON.parse(data.get(key)).delta.pages[0].title,'最新')
  reply()
  await Promise.all([last,flush])
  assert.equal(data.has(key),false)
  stop()
})
