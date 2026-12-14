import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { runInThisContext } from 'node:vm'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: { contents: `
    export * from './frontend/src/shared/editor/text/markdown-input'
    export * from './frontend/src/shared/editor/blocks/list-layout'
    export * from './frontend/src/shared/editor/blocks/block-selection'
    export * from './frontend/src/shared/editor/text/find-replace'
    export * from './frontend/src/shared/data/page-links'
    export { blocksMarkdown } from './frontend/src/shared/data/archive/archive'
    export * from './frontend/src/shared/editor/sections/section-layout'
    export * from './frontend/src/shared/editor/sections/section-operations'
    export * from './frontend/src/shared/editor/sections/section-clipboard'
    export * from './frontend/src/shared/editor/blocks/block-history'
  `, resolveDir: process.cwd() },
  bundle: true, write: false, format: 'cjs', platform: 'node', define: { 'import.meta.env.VITE_MOTION_PLATFORM': '""' },
})
const bundled = { exports: {} }
runInThisContext(`(function(module, exports, require) { ${outputFiles[0].text} })`)(bundled, bundled.exports, createRequire(import.meta.url))
const { documentLayout, sectionBlocks, moveNeighbours, moveDocumentBlock, prepareSectionCopy, pasteSectionCopy, recordBlocks, restoreBlocks } = bundled.exports
const row = (id, kind = 'text', extra = {}) => ({ id, kind, text: id, ...extra })
const col = index => ({ group: 'columns', index })
const context = { pages: [], assets: { photo: { name: 'chart.png', type: 'image/png', size: 123 } } }
const blocks = [row('first','h1'), row('summary'), row('second','h1'), row('detail','h2'), row('query','code'),
  row('photo','image',{asset:'photo', imageCaption:'Chart description', column:col(0)}), row('right','text',{column:col(1)}), row('third','h1'), row('last')]
const ids = items => items.map(item => item.id)

test('折叠节带走子标题、代码和完整分栏，同级菜单跳过后代；一次撤销恢复原序', () => {
  const layout = documentLayout(blocks)
  const folded = new Set(['first','second'])
  const expected = ['second','detail','query','photo','right']
  assert.deepEqual(ids(sectionBlocks(blocks,layout,'second')), expected)
  assert.deepEqual(moveNeighbours(blocks,layout,folded,blocks[2]), { up:blocks[0], down:blocks[7] })
  const moved = moveDocumentBlock(blocks,layout,folded,'second','first','before')
  assert.deepEqual(ids(moved), [...expected,'first','summary','third','last'])
  assert.deepEqual(documentLayout(moved).owners.get('photo'), ['second','detail'])
  assert.deepEqual(moved[3].column, col(0))
  assert.equal(moveDocumentBlock(blocks,layout,folded,'second','detail','after'), blocks)
  assert.equal(moveDocumentBlock(blocks,layout,folded,'second','first','right'), blocks)
  const afterPeer = moveDocumentBlock(blocks,layout,folded,'second','third','after')
  assert.deepEqual(ids(afterPeer), ['first','summary','third','last',...expected])
  const history = { past:[], future:[] }
  recordBlocks(history,{blocks},moved)
  assert.equal(restoreBlocks(history,{blocks:moved},false).blocks,blocks)
})

test('分栏中的标题只携带同栏后代；拖到折叠节下方会排在目标节的末段之后', () => {
  const source = [row('outer','h1'),row('left','h2',{column:col(0)}),row('leftBody','text',{column:col(0)}),
    row('right','text',{column:col(1)}),row('lastHeading','h1'),row('body')]
  const layout = documentLayout(source)
  const folded = new Set(['left','lastHeading'])
  const moved = moveDocumentBlock(source,layout,folded,'left','lastHeading','after')
  assert.deepEqual(ids(moved), ['outer','right','lastHeading','body','left','leftBody'])
  assert(moved.every(item => !item.column))
  const single = moveDocumentBlock(source,layout,folded,'right','lastHeading','after')
  assert.deepEqual(ids(single), ['outer','left','leftBody','lastHeading','body','right'])
})

test('同一节多次粘贴使用独立块与分栏 ID，保留照片引用与样式；缺少附件时可移植文本仍可读', () => {
  const chapter = sectionBlocks(blocks,documentLayout(blocks),'second')
  const copied = prepareSectionCopy(chapter,context)
  const first = pasteSectionCopy(copied,context)
  const again = pasteSectionCopy(copied,context)
  assert.equal(new Set([...ids(chapter),...ids(first),...ids(again)]).size, chapter.length*3)
  assert.equal(first[3].asset,'photo')
  assert.equal(first[3].imageCaption,'Chart description')
  assert.equal(first[3].column.group,first[4].column.group)
  assert.notEqual(first[3].column.group,again[3].column.group)
  assert.notEqual(first[3].column.group,'columns')
  assert.match(copied.markdown, /^# second\n/)
  assert.match(copied.markdown, /## detail/)
  assert.match(copied.markdown, /Chart description/)
  const portable = pasteSectionCopy(copied,{assets:{},pages:[]})
  assert(portable.every(item => !item.asset))
  assert(portable.some(item => item.text.includes('Chart description')))
  const column = [row('in','h2',{column:col(0)}), row('child','text',{column:col(0)})]
  assert(pasteSectionCopy(prepareSectionCopy(column,context),context).every(item=>!item.column))
})

test('混合列表保留编号、嵌套任务和硬换行，公式与代码可以往返', () => {
  const { editableBlocks, pastedMarkdownBlocks, blocksMarkdown, markdownShortcut } = bundled.exports
  const source = '10. A\n    - [x] B\n\n      3. C  \n         D\n    - E\n11. F'
  const original = { id: 'a', kind: 'markdown', text: source }
  const items = editableBlocks([original])
  assert.deepEqual(items.map(item => [item.kind, item.indent ?? 0, item.text]), [
    ['numbered', 0, 'A'], ['todo', 1, 'B'], ['numbered', 2, 'C\nD'], ['bullet', 1, 'E'], ['numbered', 0, 'F'],
  ])
  assert.equal(items[1].checked, true)
  assert.deepEqual([...documentLayout(items).numbers.values()], [10, 3, 11])
  assert.equal(blocksMarkdown(items, { pages: [], assets: {} }), source)
  assert.deepEqual(editableBlocks([original]), items)
  assert.equal(editableBlocks(items), items)
  assert.equal(original.text, source)
  assert.equal(editableBlocks([{...original, text: '- A\n\n  > 引用'}])[1].kind, 'quote')
  const tex = '\\frac{a}{b}'
  const display = '$$\n' + tex + '\n$$'
  assert.deepEqual(markdownShortcut('text', '$$', 'enter'), { kind: 'formula', text: '' })
  assert.equal(markdownShortcut('text', '$$' + tex + '$$', 'enter').text, tex)
  const math = pastedMarkdownBlocks('文字 $x$。\n\n' + display + '\n\n~~~js\nconst a = "$x$"\n~~~')
  assert.deepEqual(math.map(item => item.kind), ['text', 'formula', 'code'])
  assert.equal(blocksMarkdown([{ id: 'm', ...math[1] }], { pages: [], assets: {} }), display)
})

test('移动和缩进携带子树，不可跨栏缩进或移入自己的后代', () => {
  const { shiftList, normalizeListDepths } = bundled.exports
  const items = ['a','b','c','d'].map(id => ({ id, text: id, kind: 'numbered', indent: id === 'c' ? 1 : undefined }))
  const nested = shiftList(items, 1, 1, 1)
  assert.deepEqual(nested.map(i => i.indent ?? 0), [0,1,2,0])
  assert.deepEqual([...documentLayout(nested).numbers.values()], [1,1,1,2])
  assert.deepEqual(shiftList(nested, 1, 1, -1).map(i => i.indent ?? 0), [0,0,1,0])
  assert.equal(shiftList(items, 0, 0, 1), items)
  const columns = items.map((item, i) => ({ ...item, column: { group: 'g', index: i ? 1 : 0 } }))
  assert.equal(shiftList(columns, 1, 1, 1), columns)
  assert.equal(normalizeListDepths(nested.slice(1))[0].indent, undefined)
  const move = target => moveDocumentBlock(items, documentLayout(items), new Set(), 'b', target, 'after')
  assert.equal(move('c'), items)
  assert.deepEqual(move('d').map(item => item.id), ['a','d','b','c'])
})

test('列表中图片、代码、引用和表格保持层级，移动整组后编号连续', () => {
  const { blocksMarkdown, editableBlocks, selectedGroup, moveGroup } = bundled.exports
  const items = [
    { kind: 'numbered', text: 'A' },
    { kind: 'image', text: 'note', asset: 'photo', indent: 1 },
    { kind: 'code', text: 'let a = 2\n  return a', indent: 1, extra: 'js' },
    { kind: 'quote', text: 'first\nsecond', indent: 1 },
    { kind: 'markdown', text: '| A | B |\n| --- | --- |\n| 1 | 2 |', indent: 1 },
    { kind: 'numbered', text: 'B' },
  ].map((item, index) => ({ ...item, id: String(index) }))
  const markdown = blocksMarkdown(items, { pages: [], assets: {} })
  const restored = editableBlocks([{ kind: 'markdown', id: 'old', text: markdown }])
  const shape = blocks => blocks.map(b => [b.kind, b.text, b.asset, b.indent])
  assert.deepEqual(shape(restored), shape(items))
  assert.equal(documentLayout(restored).numbers.get(restored.at(-1).id), 2)
  const picked = selectedGroup(items, new Set(['0']), new Map(), new Set())
  assert.equal(picked.length, 5)
  assert.equal(moveGroup(items, picked, '1', 'after'), items)
  assert.deepEqual(moveGroup(items, picked, '5', 'after').map(item => item.id), ['5','0','1','2','3','4'])
})

test('查找替换按字面量匹配，保留格式、链接目标、公式与未改动的块', () => {
  const { replacementIndex, findHits, replaceHits } = bundled.exports
  const blocks = [
    { kind: 'text', id:'1', text:'Ab. **ab.** [Ab.](https://example.com/ab.) $ab.$', colors: [{from:0,to:3,color:'red'}] },
    { kind: 'quote', id:'2', text:'ab. abc' },
    { kind: 'formula', id:'3', text:'ab.' },
  ]
  const spans = replacementIndex(blocks)
  assert.equal(findHits(spans, 'Ab.', true).length, 2)
  const hits = findHits(spans, 'Ab.', false)
  assert.equal(hits.length, 4)
  const next = replaceHits(blocks, hits, '新')
  assert.deepEqual(next.map(item => item.text), ['新 **新** [新](https://example.com/ab.) $ab.$','新 abc','ab.'])
  assert.deepEqual(next[0].colors, [{from:0,to:1,color:'red'}])
  assert.equal(next[2], blocks[2])
})

test('副本中的引用和段落链接使用新块 ID，外部目标保持不变', () => {
  const { remapBlockPageLinks } = bundled.exports
  const pages = new Map([['p', 'new-page']])
  const anchors = new Map([['p', new Map([['a','new-block']])]])
  const item = { id: 'ref', kind: 'reference', target: 'p', targetBlock: 'a', text: '' }
  const next = remapBlockPageLinks(item, pages, anchors)
  assert.equal(next.target, 'new-page')
  assert.equal(next.targetBlock, 'new-block')
  const text = '[inside](motion-page:p#a) [outside](motion-page:other#a)'
  assert.equal(remapBlockPageLinks({kind:'text',id:'link',text}, pages, anchors).text,
    '[inside](motion-page:new-page#new-block) [outside](motion-page:other#a)')
})
