import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const bundle = await build({
  stdin: { contents: `
    export * from './frontend/src/shared/sheet/table-range'
    export * from './frontend/src/shared/sheet/table-clipboard'
    export * from './frontend/src/shared/sheet/sheet-structure'
    export * from './frontend/src/shared/sheet/sheet-merge-clipboard'
    export * from './frontend/src/shared/sheet/sheet-tools'
    export { withSheetTable, readSheetTable } from './frontend/src/shared/sheet/sheet'
    export { isSheetData } from './frontend/src/shared/sheet/sheet-validation'
    export * from './frontend/src/shared/sheet/sheet-format-painter'
    export { plainTableCell } from './frontend/src/shared/editor/text/markdown-input'
    export { writeDelimited } from './frontend/src/shared/data/archive/delimited'
  `, resolveDir: process.cwd() },
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { mergeRange, expandMergedSelection, validStructure, pasteMerges, copiedMerges,
  setSheetFilter, hiddenSheetRows, applyCellRule, sortSheetRows, conditionMatches, rangeText,
  withSheetTable, readSheetTable, isSheetData, plainCellWithFormat, clearRange, formatRange, gridHtml, pasteRange, plainTableCell, readTableClipboard, resizeSheetAxis,
  selectedCellFormat, spliceTableAxis, writeDelimited, sampleFormats, paintFormats } =
  await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`)

test('合并、剪贴和拆分保留内容，结构变更同步移动合并区与冻结边界', () => {
  const table = { rows: Array.from({ length: 5 }, (_, r) => ['a','b','c','d'].map(c => plainTableCell(c+r))), align: Array(4).fill(null), frozenRows: 1 }
  const rect = { top: 1, bottom: 2, left: 1, right: 2 }
  const merged = mergeRange(table, rect, false)
  assert.deepEqual(merged.merges, [rect])
  assert.equal(merged.rows, table.rows)
  assert.equal(mergeRange(merged, { ...rect, top: 0 }, false), merged)
  assert.equal(validStructure({ merges: [rect,rect] }, 5,4), false)
  assert.deepEqual(expandMergedSelection({ top: 2, bottom: 3, left: 2, right: 3 }, merged.merges),
    { top: 1, bottom: 3, left: 1, right: 3 })
  const inserted = spliceTableAxis(merged, 'row', 0, 0, 2)
  assert.equal(inserted.frozenRows, 3)
  assert.deepEqual(inserted.merges, [{ ...rect, top: 3, bottom: 4 }])
  const middle = spliceTableAxis(merged, 'column', 2, 0, 2)
  assert.deepEqual(middle.merges, [{ ...rect, right: 4 }])
  assert.deepEqual(spliceTableAxis(middle, 'column', 2, 2, 0).merges, merged.merges)
  const local = copiedMerges(merged, rect, new Set())
  assert.deepEqual(local, [{ top: 0, bottom: 1, left: 0, right: 1 }])
  const target = { top: 3, bottom: 4, left: 1, right: 2 }
  const pasted = pasteMerges(merged, target, local, 2, 2, new Set())
  assert.deepEqual(pasted.merges, [rect, target])
  assert.deepEqual(mergeRange(pasted, target, true).merges, [rect])
  assert.equal(mergeRange(pasted, target, true).rows, table.rows)
})

test('范围格式独立于内容编辑，清空值与剪切分别保留及移除格式', () => {
  const table = { rows: [['a', 'b'], ['c', '']].map(row => row.map(plainTableCell)), align: [null, null] }
  const top = { top: 0, bottom: 0, left: 0, right: 1 }
  const all = { ...top, bottom: 1 }
  const format = { bold: true, fill: '#fff0c0', size: 16, align: 'right' }
  const formatted = formatRange(table, top, format)
  assert.equal(formatted.rows[1], table.rows[1])
  assert.equal(formatRange(formatted, top, format), formatted)
  assert.deepEqual(selectedCellFormat(formatted, top).format, format)
  assert.deepEqual(selectedCellFormat(formatted, all).mixed, new Set(Object.keys(format)))
  assert.deepEqual(clearRange(formatted, top).rows[0][0].format, format)
  assert.equal(clearRange(formatted, top, true).rows[0][0].format, undefined)
  assert.deepEqual(pasteRange(formatted, top, [['42']]).table.rows[0][1].format, format)
  const transferred = pasteRange(formatted, all, [['42', '43']], [[null, { italic: true }]]).table
  assert.equal(transferred.rows[0][0].format, undefined)
  assert.deepEqual(transferred.rows[1][1].format, { italic: true })
  assert.deepEqual(formatRange(formatted, top, null), table)
})

test('格式刷平铺源格式、保留目标数据并跳过隐藏行', () => {
  const rows = Array.from({length: 5}, (_, r) => [plainTableCell(String(r)), plainTableCell('B' + r)])
  rows[0][0].format = { bold: true }
  rows[1][1].format = { italic: true }
  rows[4][0] = { ...rows[4][0], source: '[link](motion-page:id)', options: ['4', '5'] }
  const table = { rows, align: [null, null] }
  const source = sampleFormats(table, {top: 0, bottom: 1, left: 0, right: 1})
  const hidden = new Set([3])
  const painted = paintFormats(table, {top: 2, bottom: 2, left: 0, right: 0}, source, hidden)
  assert.deepEqual(painted.rows[2][0].format, { bold: true })
  assert.deepEqual(painted.rows[4][1].format, { italic: true })
  assert.equal(painted.rows[3], table.rows[3])
  assert.deepEqual(painted.rows[4][0], table.rows[4][0])
  assert.deepEqual(painted.rows.flat().map(c => c.text), table.rows.flat().map(c => c.text))
  assert.equal(paintFormats(painted, {top: 2, bottom: 4, left: 0, right: 1}, source, hidden), painted)
})

test('内部复制保留前导零、字面引号、制表符以及单元格内原始换行', () => {
  const cells = [['00123', '"literal"', 'first\r\nsecond', 'x\tz', ''], ['<b>', '&', '\r', '\n', '']]
  const data = { 'text/plain': writeDelimited(cells, '\t'), 'text/html': gridHtml(cells) }
  const clipboard = values => ({ types: Object.keys(values), getData: type => values[type] ?? '' })
  assert.deepEqual(readTableClipboard(clipboard(data)), cells)
  assert.deepEqual(readTableClipboard(clipboard({ 'text/plain': '"hello"' })), [['"hello"']])
  assert.match(data['text/html'], /&lt;b&gt;/)
})

test('整块粘贴可平铺和扩展，同时保留未修改行与列对齐', () => {
  const table = { rows: [['a','b'],['c','d'],['e','f']].map(row => row.map(plainTableCell)), align: [null, 'right'] }
  const bounds = { top: 1, left: 0, bottom: 2, right: 1 }
  const result = pasteRange(table, bounds, [['00123', 'x\ny']])
  assert.deepEqual(result.table.rows.slice(1).map(row => row.map(cell => cell.text)), [['00123', 'x\ny'], ['00123', 'x\ny']])
  assert.equal(result.table.rows[0], table.rows[0])
  assert.equal(result.table.align, table.align)
  const expanded = pasteRange(table, { top: 2, bottom: 2, left: 1, right: 1 }, [['first','second'],['third','']])
  assert.deepEqual(expanded.table.align, [null,'right',null])
  assert.deepEqual(expanded.end, { row: 3, column: 2 })
  assert.deepEqual(expanded.table.rows[3].map(cell => cell.text), ['', 'third', ''])
  const cleared = clearRange(table, bounds)
  assert.equal(cleared.rows[0], table.rows[0])
  assert.deepEqual(cleared.rows[1].map(cell => cell.text), ['', ''])
  assert.equal(table.rows[1][1].text, 'd')
})

test('行列尺寸只改指定轴，按像素取整，可以恢复自动尺寸', () => {
  const table = { rows: [['a', 'b'], ['c', 'd']].map(row => row.map(plainTableCell)), align: [null, 'right'] }
  const wide = resizeSheetAxis(table, 'column', 1, 175.7)
  const sized = resizeSheetAxis(wide, 'row', 0, 45)
  assert.equal(sized.rows, table.rows)
  assert.deepEqual(sized.columnWidths, [null, 176])
  assert.deepEqual(sized.rowHeights, [45])
  assert.equal(resizeSheetAxis(sized, 'row', 0, 45), sized)
  assert.equal(resizeSheetAxis(sized, 'row', 3, 55), sized)
  assert.equal(resizeSheetAxis(sized, 'row', 0, NaN), sized)
  assert.deepEqual(resizeSheetAxis(sized, 'row', 0, 5).rowHeights, [24])
  assert.deepEqual(resizeSheetAxis(sized, 'column', 0, 1e6).columnWidths, [2000, 176])
  assert.deepEqual(resizeSheetAxis(sized, 'row', 0, null), wide)
  assert.deepEqual(resizeSheetAxis(wide, 'column', 1, null), table)

  const cell = { top: 1, bottom: 1, left: 1, right: 1 }
  const pasted = pasteRange(sized, cell, [['c', ''], ['', 'e']]).table
  assert.equal(pasted.rowHeights, sized.rowHeights)
  assert.equal(pasted.columnWidths, sized.columnWidths)
  assert.deepEqual(pasted.rows[2].map(cell => cell.text), ['', '', 'e'])
})

test('增删行列与对应尺寸一起移动，新增的行列使用自动尺寸', () => {
  const table = { rows: [['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']].map(row => row.map(plainTableCell)),
    align: ['right', null, 'center'], rowHeights: [null, 78], columnWidths: [100, null, 190] }
  const inserted = spliceTableAxis(spliceTableAxis(table, 'row', 0, 0, 2), 'column', 1, 0, 2)
  assert.deepEqual(inserted.rowHeights, [null, null, null, 78])
  assert.deepEqual(inserted.columnWidths, [100, null, null, null, 190])
  assert.deepEqual(inserted.align, ['right', null, null, null, 'center'])
  assert.deepEqual(inserted.rows[3].map(cell => cell.text), ['d', '', '', 'e', 'f'])
  assert.deepEqual(spliceTableAxis(spliceTableAxis(inserted, 'column', 1, 2, 0), 'row', 0, 2, 0), table)
  assert.deepEqual(spliceTableAxis(table, 'column', 1, 2, 0).columnWidths, [100])
  assert.equal(spliceTableAxis(table, 'row', 1, 1, 0).rowHeights, undefined)
  assert.equal(spliceTableAxis(table, 'row', 3, 0, 2).rowHeights, table.rowHeights)
  assert.equal(spliceTableAxis(table, 'column', 0, 3, 0), table)
})

test('筛选按列组合、保留标题，整块复制、粘贴、清空和规则只影响可见行', () => {
  const rows = [['组','值'],['a','1'],['b','2'],['A','3']].map(row => row.map(plainTableCell))
  const filtered = setSheetFilter({ rows, align:[null,null] }, 0, 'a')
  const hidden = hiddenSheetRows(filtered), range = {top:1,bottom:3,left:1,right:1}
  assert.deepEqual([...hidden], [2])
  assert.deepEqual([...hiddenSheetRows(setSheetFilter(filtered,1,'3'))], [1,2])
  assert.deepEqual(rangeText(filtered, range, hidden), [['1'],['3']])
  const rule = {operator:'greater',value:'2',fill:'#88aa44'}
  const ruled = applyCellRule(filtered, range, hidden, {condition:rule})
  const listed = applyCellRule(ruled, range, hidden, {options:['small','large']})
  const pasted = pasteRange(listed, range, [['4'],['5']], undefined, hidden).table
  assert.deepEqual(pasted.rows.slice(1).map(r => r[1].text), ['4','2','5'])
  assert.equal(pasted.rows[2], filtered.rows[2])
  assert.equal(conditionMatches(pasted.rows[1][1].text,rule), true)
  assert.equal(conditionMatches('wrong',rule), false)
  assert.equal(conditionMatches('',{operator:'less',value:'2',fill:'#88aa44'}), false)
  const cleared = clearRange(pasted, range, true, hidden)
  assert.equal(cleared.rows[2], filtered.rows[2])
  assert.deepEqual(cleared.rows[1][1].options, ['small','large'])
  assert.equal(cleared.rows[3][1].condition, rule)
  const edited = plainCellWithFormat('small', undefined, listed.rows[1][1])
  assert.deepEqual(edited.options, listed.rows[1][1].options)
  const saved = withSheetTable({id:'sheet',kind:'markdown',text:''}, listed)
  const cloned = JSON.parse(JSON.stringify(saved))
  assert.equal(isSheetData(cloned.sheetData), true)
  assert.deepEqual(readSheetTable(cloned).filters, listed.filters)
  assert.deepEqual(readSheetTable(cloned).rows[3][1].condition, rule)
  cloned.sheetData.rows[3][1].condition.fill = 'unsafe value'
  assert.equal(isSheetData(cloned.sheetData), false)
  assert.equal(spliceTableAxis(filtered,'column',0,0,1).filters[0].column,1)
  assert.equal(spliceTableAxis(filtered,'column',0,1,0).filters,undefined)
})

test('排序保留标题、同行合并与行高，稳定处理数字和空值，拒绝跨行合并', () => {
  const table = {rows:[['标题',''],['12','a'],['-3','b'],['2','c'],['','d'],['2','e']].map(r=>r.map(plainTableCell)),
    align:[null,null],rowHeights:[null,48,null,61],merges:[{top:1,bottom:1,left:0,right:1}]}
  const asc = sortSheetRows(table,0,'asc')
  assert.deepEqual(asc.rows.map(r=>r[1].text),['','b','c','e','a','d'])
  assert.deepEqual(asc.rowHeights,[null,null,61,null,48])
  assert.deepEqual(asc.merges,[{top:4,bottom:4,left:0,right:1}])
  assert.deepEqual(sortSheetRows(table,0,'desc').rows.map(r=>r[1].text),['','a','c','e','b','d'])
  const vertical={...table,merges:[{top:1,bottom:2,left:0,right:0}]}
  assert.equal(sortSheetRows(vertical,0,'asc'),vertical)
})


test('筛选使跨行合并关联的记录整组显示或隐藏', () => {
  const rows = [['标题',''],['y',''],['y',''],['X',''],['y',''],['y','']].map(r => r.map(plainTableCell))
  const table = setSheetFilter({ rows, align:[null,null], merges:[{top:1,bottom:2,left:0,right:0},{top:2,bottom:3,left:1,right:1},{top:4,bottom:5,left:0,right:0}] },0,'X')
  assert.deepEqual([...hiddenSheetRows(table)],[4,5])
})
