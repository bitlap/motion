import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { runInThisContext } from 'node:vm'
import { build } from 'esbuild'
import { strToU8, zipSync } from 'fflate'

const { outputFiles } = await build({
  stdin: { contents: `export * from './frontend/src/shared/data/archive/archive'
    export * from './frontend/src/shared/sheet/sheet'
    export { isSheetData } from './frontend/src/shared/sheet/sheet-validation'
    export { remapBlockPageLinks } from './frontend/src/shared/data/page-links'
    export { savePageVersion } from './frontend/src/shared/data/page-versions'
    export { blockAssetIds, newPage, createEmptyWorkspace } from './frontend/src/shared/data/model'
    export { plainTableCell } from './frontend/src/shared/editor/text/markdown-input'`, resolveDir: process.cwd() },
  bundle: true, write: false, format: 'cjs', platform: 'node',
  define: { 'import.meta.env.VITE_MOTION_PLATFORM': '""' },
})
const bundled = { exports: {} }
runInThisContext(`(function(module, exports, require) { ${outputFiles[0].text}
 })`)(
  bundled, bundled.exports, createRequire(import.meta.url),
)
const { importArchive, exportPageCsv, parseCSV, sheetValues } = bundled.exports

test('工作区备份及复制保留普通表格和字段格式，CSV 仅导出值', async () => {
  const { createEmptyWorkspace, newPage, createSheetBlock, withSheetTable, readSheetTable, readSnapshot, remapBlockPageLinks } = bundled.exports
  const workspace = createEmptyWorkspace()
  const block = createSheetBlock([['编号', '名称'], ['00123', '']])
  const table = readSheetTable(block)
  const format = { font: 'mono', size: 16, underline: true, fill: '#efeeee', color: '#112233' }
  const styled = withSheetTable(block, { ...table, rows: [table.rows[0], table.rows[1].map(cell => ({ ...cell, format }))] })
  const sheet = { ...newPage(null, '明细'), sheet: true, blocks: [styled] }
  const db = { ...newPage(null, '字段示例'), database: { view: 'table', fields: [{ id:'f', name:'金额', kind:'number', format }], rows:[], titleFormat:{bold:true} } }
  workspace.pages.push(sheet, db)
  const restored = readSnapshot(JSON.stringify(workspace))
  const stored = restored.pages.at(-2).blocks[0]
  assert.deepEqual(readSheetTable(stored).rows[1][1].format, format)
  assert.deepEqual(stored.sheetData.rows[0], ['编号', '名称'])
  assert.deepEqual(remapBlockPageLinks(stored, new Map()).sheetData.rows[1], stored.sheetData.rows[1])
  assert.deepEqual(restored.pages.at(-1).database, db.database)
  assert.deepEqual(parseCSV(await exportPageCsv(sheet, workspace).blob.text()), [['编号', '名称'], ['00123', '']])
  stored.sheetData.rows[1][0].format.fill = 'invalid'
  assert.throws(() => readSnapshot(JSON.stringify(restored)))
})

test('普通 CSV 往返保留首行、首列、空行、前导零、空格、引号和格内换行', async () => {
  const raw = '\ufeff"","号码","备注"\r\n"",00123,"a, ""b""\r\nc"\r\n\r\n"  ","=1+1","@abc"\r\n,,'
  const file = new File([raw], '成绩_all.CSV')
  const result = await importArchive(file)
  assert.equal(result.pages.length, 1)
  const [page] = result.pages
  assert.equal(page.sheet, true)
  assert.equal(page.title, '成绩_all')
  const expected = [
    ['', '号码', '备注'], ['', '00123', 'a, "b"\r\nc'], ['', '', ''], ['  ', '=1+1', '@abc'], ['', '', ''],
  ]
  assert.deepEqual(sheetValues(page.blocks[0]), expected)
  const { blob, filename } = exportPageCsv(page, { pages: [page] })
  assert.deepEqual(Array.from(new Uint8Array(await blob.slice(0, 3).arrayBuffer())), [0xef, 0xbb, 0xbf])
  const again = await importArchive(new File([blob], filename))
  assert.deepEqual(sheetValues(again.pages[0].blocks[0]), expected)
  assert.equal((await importArchive(file)).pages[0].id, page.id)
  assert.notEqual((await importArchive(new File(['changed'], file.name))).pages[0].id, page.id)
})

test('单文件可以选择多维表格，Notion ZIP 中的 CSV 自动识别为多维表格', async () => {
  const raw = '名称,状态\r\n甲,完成\r\n乙,待办'
  const csv = new File([raw], '任务.csv')
  const archive = new File([zipSync({ '任务.csv': strToU8(raw) })], 'Notion.zip')
  for (const result of [await importArchive(csv, 'standard', 'database'), await importArchive(archive)]) {
    const db = result.pages.find(page => page.database)
    assert.equal(db.database.rows.length, 2)
    assert.equal(db.database.fields[0].name, '状态')
    assert.equal(db.database.fields[0].kind, 'select')
    assert.deepEqual(result.pages.filter(page => page.row).map(page => page.title), ['甲', '乙'])
  }
})

test('旧版 Markdown 独立表格仍可导出 CSV', async () => {
  const legacy = { sheet: true, title: '旧表', blocks: [{ id: 'old', kind: 'markdown', text: '| 号码 | 内容 |\n| --- | --- |\n| 0007 | x |' }] }
  const { blob } = exportPageCsv(legacy, { pages: [legacy] })
  assert.deepEqual(parseCSV(await blob.text()), [['号码', '内容'], ['0007', 'x']])
})

test('两种导入目标都拒绝残缺的单个 CSV 文件', async () => {
  const file = new File(['a,b\n"abc'], 'bad.csv')
  for (const target of ['sheet', 'database']) {
    await assert.rejects(importArchive(file, 'standard', target), /CSV 有未闭合的引号/)
  }
})

test('普通 CSV 在补齐稀疏网格之前检查矩形大小', async () => {
  // 文件不到 2 KB，第一行的列宽与后续行数相乘会超过普通表格上限。
  const csv = new File([','.repeat(999), '\n'.repeat(501)], '稀疏表.csv')
  await assert.rejects(importArchive(csv), /表格太大/)
  assert.deepEqual(parseCSV('a,b\nc', 4), [['a', 'b'], ['c']])
  assert.throws(() => parseCSV('a\nb,c,d', 5), /表格太大/)
})

test('旧表首次编辑后保留 Markdown 链接、附件、列对齐和历史快照', () => {
  const { readSheetTable, withSheetTable, blockMarkdownSource, blockPlainText, blockAssetIds, remapBlockPageLinks,
    createEmptyWorkspace, newPage, readSnapshot, pageMarkdown, plainTableCell } = bundled.exports
  const assetId = 'a'.repeat(64)
  const legacy = { id: 'inventory', kind: 'markdown', text:
    `| **编号** | 附件 |\n| :--- | ---: |\n| [详情](motion-page:old) | ![说明](motion-asset:${assetId}) |\n| 0001 | |` }
  const table = readSheetTable(legacy)
  assert.equal(readSheetTable(legacy), table)
  const updated = withSheetTable(legacy, { ...table, rows: [table.rows[0], table.rows[1], [plainTableCell('0002'), table.rows[2][1]]] })
  assert.equal(updated.text, '')
  assert.deepEqual(updated.sheetData.align, ['left', 'right'])
  assert.deepEqual(sheetValues(updated)[2], ['0002', ''])
  const workspace = createEmptyWorkspace()
  const page = { ...newPage(null, '库存'), sheet: true, blocks: [updated],
    versions: [{ id: 'before', capturedAt: new Date().toISOString(), title: '库存', blocks: [legacy] }] }
  workspace.pages.push(page)
  const restored = readSnapshot(JSON.stringify(workspace))
  const current = restored.pages.at(-1)
  assert.deepEqual(sheetValues(current.blocks[0]), sheetValues(updated))
  assert.equal(current.versions[0].blocks[0].text, legacy.text)
  assert.match(pageMarkdown(current, restored), /\*\*编号\*\*/)
  assert.match(blockMarkdownSource(remapBlockPageLinks(current.blocks[0], new Map([['old', 'new']]))), /\[详情\]\(motion-page:new\)/)
  assert.match(blockPlainText(current.blocks[0]), /0002/)
  assert.deepEqual([...blockAssetIds(current.blocks)], [assetId])
  const invalid = structuredClone(restored)
  invalid.pages.at(-1).blocks[0].sheetData.version = 2
  assert.throws(() => readSnapshot(JSON.stringify(invalid)))
})

test('表格尺寸可随工作区与版本往返，复制页面延续尺寸', () => {
  const { createEmptyWorkspace, createSheetBlock, isSheetData, newPage, readSheetTable, readSnapshot,
    remapBlockPageLinks, savePageVersion, withSheetTable } = bundled.exports
  const block = createSheetBlock([['a', 'b'], ['c', 'd']])
  const table = readSheetTable(block)
  const sized = withSheetTable(block, { ...table, rowHeights: [56], columnWidths: [null, 144] })
  assert.equal(sized.sheetData.rows, block.sheetData.rows)
  const saved = savePageVersion({ ...newPage(null, '进度'), sheet: true, blocks: [sized] })
  const workspace = createEmptyWorkspace()
  workspace.pages.push({ ...saved, blocks: [withSheetTable(sized, { ...readSheetTable(sized), rowHeights: [88] })] })
  const restored = readSnapshot(JSON.stringify(workspace)).pages.at(-1)
  assert.deepEqual(readSheetTable(restored.versions[0].blocks[0]).rowHeights, [56])
  assert.deepEqual(readSheetTable(restored.blocks[0]).rowHeights, [88])
  const copy = remapBlockPageLinks(restored.blocks[0], new Map())
  assert.deepEqual(copy.sheetData, restored.blocks[0].sheetData)
  for (const malformed of [[null, 12], [100, 100, 100], [2001], ['100'], [100.5]]) {
    assert.equal(isSheetData({ ...copy.sheetData, columnWidths: malformed }), false)
  }
})

test('单格编辑复用未改行，撤销可以取回之前的单元格', () => {
  const { createSheetBlock, readSheetTable, withSheetTable, plainTableCell } = bundled.exports
  const original = createSheetBlock([['A', 'B'], ['0001', 'a\nb']])
  const table = readSheetTable(original)
  const changed = { ...table, rows: [table.rows[0], [plainTableCell('0002'), table.rows[1][1]]] }
  const updated = withSheetTable(original, changed)
  assert.equal(updated.sheetData.rows[0], original.sheetData.rows[0])
  assert.notEqual(updated.sheetData.rows[1], original.sheetData.rows[1])
  assert.equal(readSheetTable({ ...updated }), changed)
  assert.deepEqual(sheetValues(original)[1], ['0001', 'a\nb'])
  assert.deepEqual(sheetValues(JSON.parse(JSON.stringify(updated)))[1], ['0002', 'a\nb'])
})
