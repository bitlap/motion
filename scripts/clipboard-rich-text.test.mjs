import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chrome, runEditorFixture } from './editor-browser-fixture.mjs'

test('正文剪贴板区分富文本、Markdown、纯文本及不可执行的 HTML', { skip: !chrome }, async () => {
  const result = await runEditorFixture(`
    import { clipboardBlocks, pastedFilesWithHtml } from './frontend/src/shared/editor/text/rich-paste'
    import { sheetValues } from './frontend/src/shared/sheet/sheet'
    const read = (html, plain = '', plainOnly = false) => clipboardBlocks({
      getData: type => type === 'text/html' ? html : plain,
    }, plainOnly)
    const mixed = read('<article><h2>摘要</h2><p>看 <a href="https://example.org/guide">文档</a> 和 <span style="font-weight:700">重点</span></p>' +
      '<ol start="4"><li>先读</li><li>再写</li></ol><ul><li><input type=checkbox checked>完成</li></ul>' +
      '<pre><code class="language-sql">select 1;</code></pre><table><tr><th>名称</th></tr><tr><td>A|B</td></tr></table></article>')
    const file = { id: 'test-image', kind: 'image', text: 'clipboard.png', asset: 'local-image' }
    const mixedFile = pastedFilesWithHtml('<p>前文</p><p><img src="cid:embedded"></p><p>后文</p>', [file])
    const inlineFile = pastedFilesWithHtml('<p>看<img src="cid:embedded">图</p>', [file])
    const local = '<p><a href="motion-page:notes">笔记</a> <a href="motion-page:absent">旧页</a></p><img src="motion-asset:photo" alt="图">'
    const refs = { pages: [{ id: 'notes' }], assets: { photo: {} } }
    const localPaste = clipboardBlocks({ getData: type => type === 'text/html' ? local : '' }, false, refs)
    const result = {
      localPaste: localPaste.map(b => [b.kind, b.asset ?? b.text]),
      mixedFile: mixedFile.map(b => [b.kind, b.asset ?? b.text]),
      inlineFile: inlineFile.map(b => b.text),
      screenshot: pastedFilesWithHtml('<img src="cid:embedded">', [file]).map(b => b.id),
      kinds: mixed.map(b => b.kind), text: mixed[1].text, firstNumber: mixed[2].extra, checked: mixed[4].checked,
      language: mixed[5].extra, table: sheetValues(mixed[6]),
      word: read('<p class="MsoHeading2">标题</p><p style="mso-list:l0 level1"><span style="mso-list:Ignore">2.</span>内容</p>').map(b => [b.kind, b.text]),
      nested: read('<ul><li>A<ul><li>B</li></ul></li></ul>').map(item => [item.kind, item.text, item.indent ?? 0]),
      fallback: read('<span>## title</span>', '## title')[0].kind,
      unstyled: read('<b>bold</b>', 'bold', true),
      sanitized: read('<p><strong>ok</strong><a href="javascript:bad()">label</a><script>bad()</script></p>')[0].text,
    }
    window.finishFixture(result)
  `)
  assert.deepEqual(result.localPaste, [['text', '[笔记](motion-page:notes) 旧页'], ['image', 'photo']])
  assert.deepEqual(result.kinds, ['h2','text','numbered','numbered','todo','code','markdown'])
  assert.equal(result.text, '看 [文档](https://example.org/guide) 和 **重点**')
  assert.deepEqual(result.mixedFile, [['text', '前文'], ['image', 'local-image'], ['text', '后文']])
  assert.deepEqual(result.inlineFile, ['看![clipboard.png](motion-asset:local-image)图'])
  assert.deepEqual(result.screenshot, ['test-image'])
  assert.equal(result.firstNumber, '4')
  assert.equal(result.checked, true)
  assert.equal(result.language, 'sql')
  assert.deepEqual(result.table, [['名称'], ['A|B']])
  assert.deepEqual(result.word, [['h2','标题'], ['numbered','内容']])
  assert.deepEqual(result.nested, [['bullet', 'A', 0], ['bullet', 'B', 1]])
  assert.equal(result.fallback, 'h2')
  assert.deepEqual(result.unstyled, [])
  assert.equal(result.sanitized, '**ok**label')
})
