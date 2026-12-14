import { chrome, runEditorFixture } from './editor-browser-fixture.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { zipSync, strToU8 } from 'fflate'
import { createRequire } from 'node:module'

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from './frontend/src/shared/data/archive/archive'
    export * from './frontend/src/shared/data/archive/notion-repair'
  ` },
  platform: 'node', bundle: true, write: false, format: 'cjs', define: { 'import.meta.env': '{}' },
})
const mod = { exports: {} }
new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url))
const { importArchive, exportArchive, readSnapshot, repairNotion } = mod.exports
const id = 'a'.repeat(32)
const archive = files => new File([zipSync(files)], 'export.zip')
const markdown = body => archive({ ['Test ' + id + '.md']: strToU8('# Test\n\n' + body) })
const html = (body, files = {}) => archive({ ['Test ' + id + '.html']: strToU8(body), ...files })
const workspace = pages => ({ version: 1, homeId: pages[0].id, pages, assets: {} })

test('Notion 配对导入只解析本地文件，识别折叠、分栏、书签、任务和图标', async () => {
  const input = markdown('- Open\n    - Body\n\nLeft\n\nMiddle\n\nRight\n\n[Site](https://example.org/)\n\n- [x] Done\n\n![test](https://example.org/test.png)')
  const layout = html(`<script>throw new Error()</script><div class="page-header-icon"><img src="test.png"></div>
    <details><summary>Open</summary>Body</details><div class="column-list">
    <div class="column"><p>Left</p></div><div class="column"><p>Middle</p></div>
    <div class="column"><p>Right</p></div></div>
    <a class="bookmark" href="https://example.org/"><span class="bookmark-description">Brief</span></a>`,
    { 'test.png': new Uint8Array([255,216,255,224]) })
  const result = await importArchive(input, 'standard', 'sheet', layout)
  const [page] = result.pages
  assert.match(page.icon, /^image:jpeg:/)
  assert.equal(page.blocks[0].disclosure, true)
  assert.equal(page.blocks[3].column.lane, 2)
  assert.equal(page.blocks[4].bookmark.description, 'Brief')
  assert.equal(page.blocks[5].checked, true)
  assert.equal(page.blocks[6].text, '![test](https://example.org/test.png)')
  assert.equal(result.assetFiles.size, 1)
  const repaired = repairNotion(workspace(result.notion.pages), result.notion)
  assert.deepEqual(repaired.workspace.assets, result.assets)
  assert.deepEqual(repairNotion(repaired.workspace, result.notion).changed, [])
  assert.deepEqual(readSnapshot(JSON.stringify(repaired.workspace)), JSON.parse(JSON.stringify(repaired.workspace)))
})

test('按历史块 ID 增量恢复，保留编辑、插入、删除、改名与显式布局', async () => {
  const { notion } = await importArchive(markdown('First\n\nSecond\n\nThird\n\n- [x] Task'))
  const original = notion.pages[0]
  const blocks = original.blocks
  const later = { ...blocks[0], id: 'local-copy' }
  const version = { blocks, title: original.title, capturedAt: original.updatedAt, id: 'v1' }
  const page = { ...original, title: 'Renamed', fullWidth: false, font: 'sans', favorite: true, versions: [version],
    blocks: [later, { ...blocks[1], text: 'First' }, blocks[3]] }
  notion.hints = new Map([[page.id, { fullWidth: true, mono: true }]])
  const input = workspace([page])
  const before = structuredClone(input)
  const repaired = repairNotion(input, notion)
  assert.deepEqual(input, before)
  const [fixed] = repaired.workspace.pages
  assert.deepEqual(fixed.blocks.slice(0, 2), page.blocks.slice(0, 2))
  assert.equal(fixed.blocks.length, 3)
  assert.equal(fixed.blocks[2].kind, 'todo')
  assert.deepEqual(fixed.versions[0].blocks, page.blocks)
  assert.deepEqual(fixed.versions[1], version)
  for (const key of ['title','fullWidth','font','favorite']) assert.equal(fixed[key], page[key])
  for (const patch of [{ deleted: true }, { syncConflict: {} }, { versions: [] }]) {
    assert.deepEqual(repairNotion(workspace([{ ...page, ...patch }]), notion).changed, [])
  }
  assert.deepEqual(repairNotion(repaired.workspace, notion).changed, [])
})

test('含嵌套围栏的代码和提示框在 ZIP 备份往返后仍可还原', async () => {
  const source = '<aside>\n\n💡 Tip\n\n</aside>\n\n' + '````md\n```js\nconst n = 1\n```\n````'
  const { pages } = await importArchive(markdown(source))
  assert.equal(pages[0].blocks[0].kind, 'callout')
  assert.equal(pages[0].blocks[1].kind, 'code')
  const snapshot = workspace(pages)
  const zip = await exportArchive(snapshot)
  const restored = await importArchive(new File([zip], 'backup.zip'))
  assert.deepEqual(restored.snapshot, JSON.parse(JSON.stringify(snapshot)))
})



test('按需保存外链仅修改选中图片，失败不改正文，折叠可展开和收起', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import { Editor } from './frontend/src/shared/editor/Editor'
    import { documentLayout } from './frontend/src/shared/editor/sections/section-layout'
    const policy = document.createElement('meta')
    policy.httpEquiv = 'Content-Security-Policy'
    policy.content = "img-src 'none'; connect-src 'none'"
    document.head.appendChild(policy)
    // Keep decoding deterministic under Chromium's virtual clock.
    const png = document.createElement('canvas').toDataURL('image/png').split(',')[1]
    let count = 0
    window.fetch = async () => {
      count++
      return count === 1 ? new Response('error', { status: 404 }) :
        new Response(Uint8Array.from(atob(png), c => c.charCodeAt(0)))
    }
    window.createImageBitmap = async file => {
      if (file.type !== 'image/png' || file.size !== atob(png).length) throw new Error('Unexpected PNG')
      // 避免异步解码线程与 Chromium 虚拟时钟竞速，仍返回可关闭的真实 ImageBitmap。
      const canvas = new OffscreenCanvas(1, 1)
      canvas.getContext('2d').fillRect(0, 0, 1, 1)
      return canvas.transferToImageBitmap()
    }
    const ref = '![link](https://example.invalid/image.png)'
    let blocks = [{ id: '1', kind: 'markdown', text: 'Intro ' + ref + ' ' + ref },
      { id: '2', kind:'markdown', text:'Title\\n\\nBody', disclosure:true }]
    const root = createRoot(document.body.appendChild(document.createElement('main')))
    const assets = {}
    flushSync(() => root.render(React.createElement(Editor, {
      blocks, assets, pages: [], sections:documentLayout(blocks), folded:new Set(), history:{past:[],future:[]},
      readPageBlocks: () => blocks, update: next => { blocks = next },
      addAttachment: async file => { assets.local = file.type; return 'local' },
    })))
    const toggle = () => document.querySelector('.document-disclosure button')
    const save = () => document.querySelectorAll('.remote-image button')[1]
    const tick = () => new Promise(resolve => setTimeout(resolve, 20))
    ;(async () => {
      const before = count
      toggle().click()
      await tick()
      const expanded = toggle().getAttribute('aria-expanded')
      toggle().click()
      await tick()
      save().click()
      await tick()
      const failed = blocks[0].text.endsWith(ref) && !!document.querySelector('.remote-image [role=alert]')
      save().click()
      for (let i = 0; i < 25 && !blocks[0].text.includes('motion-asset:local'); i++) await tick()
      window.finishFixture({before, count, expanded, collapsed: toggle().getAttribute('aria-expanded'),
        failed, saved: assets.local, correct: blocks[0].text === 'Intro ' + ref + ' ![link](motion-asset:local)'})
    })().catch(e => window.finishFixture({error: String(e)}))
  `, { virtualTimeBudget: 1500 })
  assert.deepEqual(result, { before: 0, count: 2, expanded: 'true', collapsed: 'false', failed: true, saved: 'image/png', correct: true })
})

test('Notion 和 Markdown 导入都保留多层待办与公式，并能从备份恢复', async () => {
  const source = '- [x] A\n  - B\n    1. C\n\n$$\n\\sum_{i=1}^n i\n$$'
  for (const input of [markdown(source), new File([source], 'math.md')]) {
    const { pages } = await importArchive(input)
    assert.deepEqual(pages[0].blocks.map(item => [item.kind, item.indent ?? 0, item.text]), [
      ['todo',0,'A'], ['bullet',1,'B'], ['numbered',2,'C'], ['formula',0,'\\sum_{i=1}^n i'],
    ])
    assert.equal(pages[0].blocks[0].checked, true)
    const snapshot = workspace(pages)
    const restored = await importArchive(new File([await exportArchive(snapshot)], 'test.zip'))
    assert.deepEqual(restored.snapshot, JSON.parse(JSON.stringify(snapshot)))
  }
})

test('备份恢复保留段落引用、行内样式和列表子块', async () => {
  const { pages } = await importArchive(markdown('Intro'))
  const [page] = pages
  page.blocks = [
    { id:'intro',kind:'bullet',text:'<u>重点</u> ~~旧值~~', colors:[{from:3,to:5,color:'orange',background:true}] },
    { id:'code',kind:'code',text:'return 1',indent:1 },
    { id:'ref',kind:'reference',target:page.id,targetBlock:'intro',text:'' },
  ]
  const snapshot = workspace(pages)
  const restored = await importArchive(new File([await exportArchive(snapshot)], 'test.zip'))
  assert.deepEqual(restored.snapshot, JSON.parse(JSON.stringify(snapshot)))
})

test('待办下的引用和代码保留独立编辑能力', async () => {
  const { pages } = await importArchive(markdown('- [x] Done\n\n  > Note\n\n  ~~~js\n  const n = 1\n  ~~~'))
  assert.deepEqual(pages[0].blocks.map(item => [item.kind, item.text, item.indent ?? 0]), [
    ['todo','Done',0], ['quote','Note',1], ['code','const n = 1',1],
  ])
})

test('代码块的标题和折叠状态经过备份、Markdown 导出和导入后保留', async () => {
  const code = { id: 'c', kind: 'code', extra: 'ts', text: 'const ticks = "```"', codeCollapsed: true,
    codeTitle: '示例 "motion-collapsed" & `app` \\src', codeWrap: true, codeHeight: 180 }
  const page = { id: 'doc', title: 'Demo', parentId: null, updatedAt: new Date().toISOString(), blocks: [code] }
  const library = workspace([page])
  assert.deepEqual(readSnapshot(JSON.stringify(library)).pages[0].blocks[0], code)
  const md = mod.exports.pageMarkdown(page, library)
  const { pages } = await importArchive(new File([md], 'demo.md'))
  const [restored] = pages[0].blocks
  assert.equal(restored.codeTitle, code.codeTitle)
  assert.equal(restored.codeCollapsed, true)
  assert.equal(restored.text, code.text)
  assert.equal(restored.extra, 'ts')
  for (const invalid of [{codeTitle: 'a\nb'}, {codeCollapsed: 'false'}]) {
    assert.throws(() => readSnapshot(JSON.stringify(workspace([{ ...page, blocks: [{...code, ...invalid}] }]))))
  }
})
