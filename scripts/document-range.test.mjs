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
      marked: texts(marked), unmarked: texts(formatDocumentRange(marked, selection, '**')),
      merged: texts(merged.blocks), caret: merged.caret, broken: texts(broken.blocks), nextOffset: broken.caret.offset,
      soft: texts(replaceDocumentRange(blocks, selection, '\\n').blocks), copied,
      keptFormatting: texts(replaceDocumentRange(rich, selection, 'X').blocks),
    })
  `)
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
