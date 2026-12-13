import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { runInThisContext } from 'node:vm'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: { contents: `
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
