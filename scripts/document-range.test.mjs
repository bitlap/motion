import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chrome, runEditorFixture } from './editor-browser-fixture.mjs'

test('跨段选区按可见字符截取，可替换、换行和切换格式', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import { copyDocumentRange, formatDocumentRange, replaceDocumentRange } from './frontend/src/shared/editor/text/document-range'
    const blocks = [{ id: 'a', kind: 'text', text: 'abcdef' }, { id: 'b', kind: 'text', text: 'uvwxyz' }]
    const selection = { anchor: { id: 'b', offset: 3 }, focus: { id: 'a', offset: 2 } }
    const texts = blocks => blocks.map(item => item.text)
    const marked = formatDocumentRange(blocks, selection, '**')
    const merged = replaceDocumentRange(blocks, selection, '译')
    const broken = replaceDocumentRange(blocks, selection, { paragraphBreak: true })
    const rich = [{ id: 'a', kind: 'text', text: '[abcdef](https://example.org)' }, { id: 'b', kind: 'bullet', text: '**uvwxyz**' }]
    const copied = copyDocumentRange(rich, selection)
    window.finishFixture({
      multiline: texts(replaceDocumentRange(blocks, selection, '甲\\n乙\\n丙').blocks),
      marked: texts(marked), unmarked: texts(formatDocumentRange(marked, selection, '**')),
      merged: texts(merged.blocks), caret: merged.caret, broken: texts(broken.blocks), nextOffset: broken.caret.offset,
      soft: texts(replaceDocumentRange(blocks, selection, '\\n').blocks), copied,
      keptFormatting: texts(replaceDocumentRange(rich, selection, 'X').blocks),
    })
  `)
  assert.deepEqual(result.multiline, ['ab甲','乙','丙xyz'])
  assert.deepEqual(result.marked, ['ab**cdef**', '**uvw**xyz'])
  assert.deepEqual(result.unmarked, ['abcdef', 'uvwxyz'])
  assert.deepEqual(result.merged, ['ab译xyz'])
  assert.deepEqual(result.caret, { id: 'a', offset: 3 })
  assert.deepEqual(result.broken, ['ab', 'xyz'])
  assert.equal(result.nextOffset, 0)
  assert.deepEqual(result.soft, ['ab\nxyz'])
  assert.equal(result.copied.plain, 'cdef\nuvw')
  assert.match(result.copied.html, /href="https:\/\/example\.org"/)
  assert.match(result.copied.html, /<strong>uvw<\/strong>/)
  assert.deepEqual(result.keptFormatting, ['[ab](https://example.org)X**xyz**'])
})

test('上下键只在可视行边界跨段，跳过折叠区域和非文本块，保留水平位置', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import { adjacentBlock, enterBlock, leavingLine } from './frontend/src/shared/editor/text/block-navigation'
    import { selectBlockField, readBlockField } from './frontend/src/shared/editor/text/InlineBlockInput'
    const root = document.body.appendChild(document.createElement('main'))
    root.style.cssText = 'font: 16px/24px monospace; width: 10ch; white-space: pre-wrap; overflow-wrap: anywhere'
    root.innerHTML = '<div data-caret-target contenteditable id="a">12345678901234567890</div>' +
      '<div hidden><div data-caret-target>hidden</div></div><div class="editor-row" data-kind="code">code</div>' +
      '<div data-caret-target contenteditable id="b">abcdefghij</div><div data-caret-target contenteditable id="draft"></div>'
    const [a,b,draft] = root.querySelectorAll('[contenteditable]')
    a.focus()
    selectBlockField(a, 4)
    const inside = leavingLine(a, true)
    selectBlockField(a, 14)
    const x = leavingLine(a, true)
    b.focus()
    enterBlock(b, { x, forward: true })
    const start = readBlockField(b).start
    a.focus()
    enterBlock(a, { x, forward: false })
    window.finishFixture({
      inside: inside === undefined, edge: Number.isFinite(x), start, end: readBlockField(a).start,
      next: adjacentBlock(root, a, true)?.id, previous: adjacentBlock(root, b, false)?.id,
      draft: adjacentBlock(root, b, true)?.id, last: !adjacentBlock(root, draft, true),
    })
  `)
  assert.deepEqual(result, { inside: true, edge: true, start: 4, end: 14, next: 'b', previous: 'a', draft: 'draft', last: true })
})

test('行首列表标记加空格保留光标后的正文，普通空格和行中标记不转换', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import { markdownShortcut } from './frontend/src/shared/editor/text/markdown-input'
    const run = (prefix, suffix = '') => markdownShortcut('text', prefix, 'space', suffix)
    window.finishFixture([
      run('-'), run('*', '已有正文'), run('  -', '**粗体**'), run(''), run('a-'), run('**'), run('#', '内容'),
      markdownShortcut('text', '-', 'enter'), markdownShortcut('bullet', '*', 'space'), run('---'),
    ])
  `)
  assert.deepEqual(result, [
    { kind: 'bullet', text: '' }, { kind: 'bullet', text: '已有正文' }, { kind: 'bullet', text: '**粗体**' },
    null, null, null, null, null, null, { kind: 'divider', text: '' },
  ])
})

test('左右键按可见块首尾跳转，保留富文本边界和块内换行', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import { enterBlock } from './frontend/src/shared/editor/text/block-navigation'
    import { blockFieldAtEdge, inlineContent, readBlockField, selectBlockField } from './frontend/src/shared/editor/text/InlineBlockInput'
    const field = document.body.appendChild(inlineContent('**粗体**和[链接](https://example.org)'))
    field.contentEditable = 'true'
    field.style.whiteSpace = 'pre-wrap'
    field.focus()
    const edges = () => [blockFieldAtEdge(field, false), blockFieldAtEdge(field, true)]
    const result = []
    const selection = getSelection()
    selection.collapse(field.querySelector('strong').firstChild, 0)
    result.push(edges())
    selection.collapse(field.querySelector('a').firstChild, 2)
    result.push(edges())
    selection.selectAllChildren(field)
    result.push(edges())
    field.replaceChildren(...inlineContent('A\\nB\\n').childNodes)
    selectBlockField(field, 2)
    result.push(edges())
    enterBlock(field, { forward: false })
    result.push(edges(), readBlockField(field).start)
    enterBlock(field, { forward: true })
    result.push(edges(), readBlockField(field).start)
    field.replaceChildren()
    enterBlock(field, { forward: true })
    result.push(edges())
    window.finishFixture(result)
  `)
  assert.deepEqual(result, [
    [true, false], [false, true], [false, false], [false, false],
    [false, true], 4, [true, false], 0, [true, true],
  ])
})

test('编辑器在真实 DOM 中缩进续写、跨段选择、批量改列表与撤销，公式按源码定位', { skip: !chrome }, async () => {
  const result = await runEditorFixture(String.raw`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import { Editor } from './frontend/src/shared/editor/Editor'
    import { documentLayout } from './frontend/src/shared/editor/sections/section-layout'
    import { editableBlocks } from './frontend/src/shared/editor/text/markdown-input'
    import { visibleText, copyDocumentRange } from './frontend/src/shared/editor/text/document-range'
    import { selectBlockField } from './frontend/src/shared/editor/text/InlineBlockInput'
    import { clipboardBlocks } from './frontend/src/shared/editor/text/rich-paste'
    const root = createRoot(document.body.appendChild(document.createElement('main')))
    let blocks = [
      { id: 'a', kind: 'numbered', text: 'one' },
      { id: 'b', kind: 'numbered', text: 'two' },
      { id: 'm', kind: 'formula', text: '\\frac{a}{b}' },
      { id: 'c', kind: 'text', text: '值为 $x_i^2$ 元' },
      { id: 'd', kind: 'formula', text: '\\invalid{' },
      { id: 'e', kind: 'text', text: '从 $5 到 $10' },
      { id: 'f', kind: 'text', text: 'edit' },
    ]
    blocks = editableBlocks(blocks)
    const history = { past: [], future: [] }
    const render = () => root.render(React.createElement(Editor, {
      blocks, assets: {}, pages: [], sections: documentLayout(blocks), folded: new Set(), history,
      readPageBlocks: () => blocks, update: next => { blocks = next === history.current ? next : editableBlocks(next); render() },
    }))
    const find = selector => document.querySelector(selector)
    const key = (key, options = {}) => flushSync(() => document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })))
    const click = selector => flushSync(() => find(selector).click())
    const out = {}
    try {
      flushSync(render)
      out.math = [!!find('#block-m .katex'), !!find('#block-c .katex'), !!find('#block-d .formula-error'),
        !find('#block-e .katex'), visibleText(find('#block-c .block-content'))]
      click('#block-b .block-content')
      selectBlockField(document.activeElement, 3)
      key('Tab')
      out.depth = blocks[1].indent
      const copy = copyDocumentRange(blocks, { anchor: { id: 'a', offset: 0 }, focus: { id: 'b', offset: 3 } })
      const pasted = clipboardBlocks({ getData: type => type === 'text/html' ? copy.html : copy.plain })
      out.roundtrip = pasted.map(item => [item.kind, item.indent ?? 0, item.text])
      key('Enter')
      out.continued = [blocks[2].kind, blocks[2].indent, blocks[2].text]
      key('Backspace')
      out.outdent = blocks[2].indent ?? 0
      key('a', { metaKey: true })
      out.selected = document.activeElement.matches('.document-range-input')
      out.toolbar = !find('.document-range-toolbar').hidden
      click('.document-range-toolbar button:nth-child(4)')
      out.kinds = blocks.slice(0, 4).map(item => item.kind)
      key('z', { metaKey: true })
      out.undo = blocks.slice(0, 3).map(item => item.kind)
      click('#block-f .block-content')
      flushSync(() => {
        document.activeElement.textContent = '$$x^2$$'
        selectBlockField(document.activeElement, 7)
        document.activeElement.dispatchEvent(new InputEvent('input', { bubbles: true }))
      })
      key('Enter')
      out.formula = [blocks.at(-1).kind, blocks.at(-1).text, document.activeElement.tagName]
    } catch (e) { out.error = String(e) }
    window.finishFixture(out)
  `, { virtualTimeBudget: 1500 })
  assert.deepEqual(result, {
    math: [true, true, true, true, '值为 $x_i^2$ 元'], depth: 1, roundtrip: [['numbered', 0, 'one'], ['numbered', 1, 'two']],
    continued: ['numbered', 1, ''], outdent: 0, selected: true, toolbar: true, kinds: ['bullet','bullet','bullet','formula'],
    undo: ['numbered','numbered','numbered'], formula: ['formula', 'x^2', 'TEXTAREA'],
  })
})

test('格式、引用跳转、混合框选和整组删除撤销', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import { Editor } from './frontend/src/shared/editor/Editor'
    import { linkAt, safeLink } from './frontend/src/shared/editor/text/LinkDialog'
    import { documentLayout } from './frontend/src/shared/editor/sections/section-layout'
    import { formatDocumentRange, colorDocumentRange } from './frontend/src/shared/editor/text/document-range'
    import { selectBlockField } from './frontend/src/shared/editor/text/InlineBlockInput'
    const root = createRoot(document.body.appendChild(document.createElement('main')))
    const history = { past: [], future: [] }
    const folded = new Set()
    const out = {}
    const pages = [{ id: 'other', title: 'Other', blocks: [{ id: 'para', kind: 'text', text: 'original' }] }]
    let blocks = [
      { id:'a', kind:'text', text:'hello' },
      { id:'b', kind:'divider', text:'' },
      { id:'c', kind:'reference', target:'other', targetBlock:'para', text:'' },
      { id:'d', kind:'text', text:'[go](motion-page:other#para)' },
    ]
    const render = () => root.render(React.createElement(Editor, {
      blocks, pageId:'doc', assets:{}, pages, sections:documentLayout(blocks), folded, history,
      readPageBlocks: () => blocks, update: next => { blocks = next; render() },
      openPage: (id, event) => { out.targets.push([id,event.blockId]) },
    }))
    const find = selector => document.querySelector(selector)
    const key = (key, options = {}) => flushSync(() => document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles:true, cancelable:true, ...options })))
    const click = selector => flushSync(() => find(selector).click())
    try {
      flushSync(render)
      out.targets = []
      click('.block-reference')
      click('.inline-page')
      out.label = linkAt('d', blocks[3].text, 2, 2).label
      out.unsafe = safeLink('javascript:alert(1)')
      click('#block-a .block-content')
      selectBlockField(document.activeElement, 1, 4)
      key('u', {metaKey:true})
      out.underline = blocks[0].text
      out.shown = find('#block-a .inline-block-input u')?.textContent
      const sel = { anchor:{id:'a',offset:1},focus:{id:'a',offset:4} }
      const struck = formatDocumentRange(blocks, sel, '~~')
      const highlighted = colorDocumentRange(struck, sel, 'red', true)
      out.background = highlighted[0].colors?.[0]?.background
      out.cleared = formatDocumentRange(highlighted, sel, 'clear')[0].text
      const editor = find('.editor')
      editor.style.marginLeft = '50px'
      const start = find('#block-a').getBoundingClientRect()
      const end = find('#block-c').getBoundingClientRect()
      const pointer = (type, x, y) => flushSync(() => editor.dispatchEvent(new PointerEvent(type, {
        pointerId: 1, pointerType:'mouse', clientX:x, clientY:y, button:0, bubbles:true, cancelable:true,
      })))
      pointer('pointerdown',start.left-10,start.top+1)
      pointer('pointermove',end.left+20,end.bottom-2)
      pointer('pointerup',end.left+20,end.bottom-2)
      out.group = document.querySelectorAll('[data-group-selected]').length
      key('Delete')
      out.after = blocks.map(item => item.id)
      key('z',{ metaKey:true })
      out.undo = blocks.map(item => item.id)
    } catch (e) { out.error = String(e) }
    window.finishFixture(out)
  `, { virtualTimeBudget: 2000 })
  assert.deepEqual(result, {
    targets: [['other','para'],['other','para']], label:'go', unsafe:'', underline:'h<u>ell</u>o', shown:'ell',
    background:true, cleared:'hello', group:3, after:['d'], undo:['a','b','c','d'],
  })
})

test('代码块原位命名、折叠复制、撤销及嵌套 Markdown 编辑', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import { Editor } from './frontend/src/shared/editor/Editor'
    import { documentLayout } from './frontend/src/shared/editor/sections/section-layout'
    const root = createRoot(document.body.appendChild(document.createElement('main')))
    const history = { past: [], future: [] }
    const out = {}
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { out.copied = text } } })
    let blocks = [
      { id:'a', kind:'code', text:'hello()', codeWrap:true, codeHeight:180 },
      { id:'b', kind:'markdown', text:'~~~js linenos\\nrun()\\n~~~' },
    ]
    const render = () => root.render(React.createElement(Editor, {
      blocks, pageId:'doc', assets:{}, pages:[], sections:documentLayout(blocks), folded:new Set(), history,
      readPageBlocks: () => blocks, update: next => { blocks = next; render() },
    }))
    const find = selector => document.querySelector(selector)
    const click = selector => flushSync(() => find(selector).click())
    const rename = (id, title) => flushSync(() => {
      const field = find('#block-' + id + ' .code-title')
      field.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, title)
      field.dispatchEvent(new Event('input', { bubbles:true }))
    })
    // Wait for React.lazy and CodeMirror mounts before exercising the toolbar.
    const observer = new MutationObserver(() => {
      if (!find('#block-a .cm-content') || !find('#block-b .cm-content')) return
      observer.disconnect()
      try {
        const content = find('#block-a .cm-content')
        rename('a', '示例')
        click('#block-a .code-fold')
        out.folded = !!content.closest('[hidden]') && blocks[0].codeCollapsed
        out.title = blocks[0].codeTitle
        click('#block-a .code-copy')
        flushSync(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'z', metaKey:true, bubbles:true})))
        out.restored = content === find('#block-a .cm-content') && !content.closest('[hidden]') &&
          find('#block-a .code-wrap').ariaPressed === 'true' && blocks[0].codeHeight === 180
        rename('a', '')
        out.cleared = blocks[0].codeTitle === undefined
        rename('b', '入口')
        click('#block-b .code-fold')
        out.markdown = blocks[1].text
        out.embedded = !!find('#block-b .cm-content').closest('[hidden]')
      } catch (e) { out.error = String(e) }
      window.finishFixture(out)
    })
    observer.observe(document.querySelector('main'), { childList:true, subtree:true })
    React.act(async () => render()).then(() => {
      if (!find('#block-a .cm-content') || !find('#block-b .cm-content')) {
        window.finishFixture({error: document.querySelector('main').innerHTML.slice(0,1800)})
      }
    })
  `, { virtualTimeBudget: 5000 })
  assert.deepEqual(result, { folded:true, title:'示例', copied:'hello()', restored:true, cleared:true,
    markdown:'~~~js linenos title="入口" motion-collapsed\nrun()\n~~~', embedded:true })
})

test('文件提及保留正文，独立文件块可切换视图、预览和跟随改名', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import { Editor } from './frontend/src/shared/editor/Editor'
    import { documentLayout } from './frontend/src/shared/editor/sections/section-layout'
    import { readBlockField } from './frontend/src/shared/editor/text/InlineBlockInput'
    import { translate as t } from './frontend/src/shared/i18n'
    import { storeFile } from './frontend/src/shared/files/storage'
    import { block, newPage } from './frontend/src/shared/data/model'
    async function run() {
      const { id, asset } = await storeFile(new File(['sample text'], 'report.txt'))
      const dir = { ...newPage(null, 'Demo'), fileKind:'folder', blocks:[] }
      const file = { ...newPage(dir.id, asset.name), fileKind:'file', blocks:[{ ...block('file'), asset:id }] }
      const root = createRoot(document.body.appendChild(document.createElement('main')))
      let blocks = [block(), block()]
      const history = { past:[], future:[] }
      const opened = []
      const render = () => root.render(React.createElement(Editor, {
        blocks, pages:[dir, file], assets:{ [id]:asset }, sections:documentLayout(blocks), folded:new Set(), history,
        openPage:id => opened.push(id), readPageBlocks:() => blocks, update:next => { blocks = next; render() },
      }))
      const get = s => document.querySelector(s)
      const click = s => flushSync(() => get(s).click())
      const wait = async s => {
        for (let i = 0; i < 100; i++) {
          if (get(s)) return get(s)
          await new Promise(r => setTimeout(r, 25))
        }
        throw Error(s)
      }
      const type = text => flushSync(() => {
        const field = document.activeElement
        field.textContent = text
        getSelection().collapse(field.firstChild, text.length)
        field.dispatchEvent(new Event('input', { bubbles:true }))
      })
      flushSync(render)
      click('.block-content')
      type('See @report')
      click('[role=option]')
      const mention = get('.inline-block-input [data-file-mention]')
      const intact = readBlockField(document.activeElement).value === 'See [@report.txt](motion-page:' + file.id + ') '
      mention.dispatchEvent(new MouseEvent('mouseover', { bubbles:true }))
      const path = (await wait('.file-mention-tip')).textContent.includes('Demo')
      mention.click()
      flushSync(() => get('[data-editor-entry] .inline-block-input').focus())
      type('/file')
      click('[role=option]')
      await wait('.sf-picker button')
      click('.sf-picker button:last-child')
      const card = get('.doc-file').dataset.display
      click('.doc-file-tools [title="' + t('仅文件名') + '"]')
      const name = blocks[1].fileDisplay
      click('.doc-file-tools [title="' + t('文件名和预览') + '"]')
      const preview = blocks[1].fileDisplay
      file.title = 'revised.txt'
      flushSync(render)
      const renamed = get('.doc-file-meta strong').textContent
      const label = get('.block-content [data-file-mention]').textContent
      click('.block-content [data-file-mention]')
      const linked = opened.length === 2 && opened.every(id => id === file.id)
      click('.doc-file-header')
      const content = (await wait('.sf-modal pre')).textContent
      window.finishFixture({ intact, path, linked, card, name, preview, renamed, label, content })
    }
    run().catch(e => window.finishFixture({ error:String(e), trace:String(e.stack).slice(0,180), body:document.body.innerText.slice(-165) }))
  `, { virtualTimeBudget: 9000, inMemoryAssets: true })
  assert.deepEqual(result, { intact:true, path:true, linked:true, card:'card', name:'name', preview:'preview', renamed:'revised.txt', label:'@revised.txt', content:'sample text' })
})

test('双击块间留白插入正文并聚焦，支持分栏和撤销，双击正文不插入', { skip: !chrome }, async () => {
  const css = await readFile('frontend/src/shared/ui/styles.css', 'utf8')
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import { Editor } from './frontend/src/shared/editor/Editor'
    import { documentLayout } from './frontend/src/shared/editor/sections/section-layout'
    const root = createRoot(document.body.appendChild(document.createElement('main')))
    const history = { past:[], future:[] }
    const row = (id, column) => ({id, kind:'text', text:id, column})
    const left = {group:'g',index:0}
    let blocks=[row('a'),row('b'),row('c',left),row('d',left),row('e',{group:'g',index:1})]
    const render=()=>root.render(React.createElement(Editor,{
      blocks, pages:[], assets:{}, history, pageId:'doc', sections:documentLayout(blocks), folded:new Set(),
      readPageBlocks:()=>blocks, update:next=>{blocks=next;render()},
    }))
    document.head.appendChild(document.createElement('style')).textContent=${JSON.stringify(css)}
    const get=s=>document.querySelector(s)
    function double(target,y){
      flushSync(()=>target.dispatchEvent(new MouseEvent('dblclick',{clientY:y,bubbles:true,detail:2})))
    }
    const gap=id=>get('#block-'+id).getBoundingClientRect().top-1
    flushSync(render)
    double(get('#block-a .block-content'),gap('b'))
    const unchanged=blocks.length===5
    double(get('.editor'),gap('b'))
    const focused=document.activeElement.closest('.editor-row')?.dataset.editorBlock===blocks[1].id
    const inserted=blocks[1].kind==='text'&&blocks[1].text===''&&blocks[2].id==='b'
    flushSync(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'z',metaKey:true,bubbles:true})))
    const undo=blocks.map(b=>b.id).join('')==='abcde'
    flushSync(()=>get('.editor-column').dispatchEvent(new MouseEvent('click',{clientY:gap('d'),bubbles:true,detail:1})))
    const columnFocus=document.activeElement.closest('.editor-row')?.dataset.editorBlock==='d'
    double(get('.editor-column'),gap('d'))
    const column=blocks[3].text===''&&blocks[3].column?.index===0&&blocks[4].id==='d'
    finishFixture({unchanged,focused,inserted,undo,column,columnFocus})
  `, {virtualTimeBudget:3000})
  assert.deepEqual(result,{unchanged:true,focused:true,inserted:true,undo:true,column:true,columnFocus:true})
})

test('单击标题上方的留白就近聚焦，优先已有空行，双击仍只插入一行', { skip: !chrome }, async () => {
  const css = await readFile('frontend/src/shared/ui/styles.css', 'utf8')
  const result = await runEditorFixture(`
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import { Editor } from './frontend/src/shared/editor/Editor'
    import { documentLayout } from './frontend/src/shared/editor/sections/section-layout'
    import { createTypedPage, documentTemplates } from './frontend/src/shared/workspace/pages/create-page'
    document.head.appendChild(document.createElement('style')).textContent=${JSON.stringify(css)}
    const root = createRoot(document.body.appendChild(document.createElement('main')))
    const history = { past:[], future:[] }
    const project = documentTemplates.find(t=>t.name==='项目计划')
    let blocks=createTypedPage(null,'','document',project).blocks
    const original=blocks
    const render=()=>root.render(React.createElement(Editor,{
      blocks, pages:[], assets:{}, history, pageId:'doc', sections:documentLayout(blocks), folded:new Set(),
      readPageBlocks:()=>blocks, update:next=>{blocks=next;render()},
    }))
    flushSync(render)
    const row=i=>document.getElementById('block-'+original[i].id)
    const active=()=>document.activeElement.closest('.editor-row')?.dataset.editorBlock
    function click(i,dy,detail=1) {
      const rect=row(i).getBoundingClientRect()
      const clientX=rect.left+120,clientY=rect.top+dy
      const target=document.elementFromPoint(clientX,clientY)
      flushSync(()=>target.dispatchEvent(new MouseEvent(detail===2?'dblclick':'click',{clientX,clientY,detail,bubbles:true})))
      return original.findIndex(b=>b.id===active())
    }
    const blank=click(2,13)
    // 只派发 click 无法覆盖 WebKit 在按下时先失焦、松开时重新进入编辑的问题。
    const field=document.activeElement
    function stablePress(dy) {
      const rect=row(2).getBoundingClientRect()
      const p={clientX:rect.left+120,clientY:rect.top+dy,bubbles:true,cancelable:true,pointerId:1,pointerType:'mouse'}
      const target=document.elementFromPoint(p.clientX,p.clientY)
      flushSync(()=>{
        if (target.dispatchEvent(new PointerEvent('pointerdown',p)) &&
            target.dispatchEvent(new MouseEvent('mousedown',p))) field.blur()
      })
      const stable=document.activeElement===field && !document.querySelector('.block-marquee')
      flushSync(()=>target.dispatchEvent(new PointerEvent('pointerup',p)))
      click(2,dy)
      return stable && document.activeElement===field
    }
    const steady=[7,-1,1,7].every(stablePress)
    const margin=click(2,-1)
    const above=click(4,3)
    const below=click(4,13)
    const unchanged=blocks===original && history.past.length===0
    click(2,6)
    click(2,6,2)
    const doubled=blocks.length===original.length+1 && blocks[2].kind==='text' && active()===blocks[2].id
    finishFixture({blank,steady,margin,above,below,unchanged,doubled})
  `, {virtualTimeBudget:3000})
  assert.deepEqual(result,{blank:1,steady:true,margin:1,above:3,below:4,unchanged:true,doubled:true})
})
