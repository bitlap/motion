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
