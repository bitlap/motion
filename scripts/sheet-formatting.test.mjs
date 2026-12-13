import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: { contents: `
    export * from './frontend/src/shared/data/cell-format'
    export * from './frontend/src/shared/sheet/sheet-formatting'
    export { gridHtml } from './frontend/src/shared/sheet/table-clipboard'
  `, resolveDir: process.cwd() },
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { borderSides, cellFormatStyle, cellFormatCss, displayCellValue, gridHtml, isCellFormat,
  setRangeBorders, sheetOverflowWidth, stepRangeDecimals } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)

const cell = (text, format) => ({ source: text, text, ...(format && { format }) })
const all = { top: 0, bottom: 2, left: 0, right: 2 }
const grid = { rows: Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => cell('0.125'))), align: [null, null, null] }

test('范围外框按可见区域计算且清除边框保留其他格式和下拉选项', () => {
  const tagged = structuredClone(grid)
  tagged.rows[2][0].options = ['0.125', '5']
  const edged = setRangeBorders(tagged, all, 'outside', new Set([0]))
  assert.equal(edged.rows[0], tagged.rows[0])
  assert.deepEqual(edged.rows[1].map(c => c.format.borders), [borderSides.left | borderSides.top, borderSides.top, borderSides.top | borderSides.right])
  assert.deepEqual(edged.rows[2].map(c => c.format.borders), [12, 4, 6])
  assert.deepEqual(setRangeBorders(edged, all, 'clear'), tagged)
  const every = setRangeBorders(edged, all, 'all')
  assert.ok(every.rows.flat().every(c => c.format.borders === 15))
  assert.equal(setRangeBorders(every, all, 'all'), every)
  assert.ok(!isCellFormat({ borders: 16 }))
})

test('数字格式仅影响显示，精度逐格调整，复制 HTML 保留明文原值', () => {
  assert.equal(displayCellValue('00017'), '00017')
  assert.equal(displayCellValue('0.123', { number: 'percent', decimals: 1 }, 'en'), '12.3%')
  assert.equal(displayCellValue('1234567890123456789.12', { number: 'number', decimals: 2 }, 'en'), '1,234,567,890,123,456,789.12')
  assert.equal(displayCellValue('1,234.5', { number: 'currency' }, 'zh-CN').replaceAll(/[^\d.,]/g, ''), '1,234.50')
  assert.equal(displayCellValue('待确认', { number: 'currency' }), '待确认')
  const before = { rows: [[cell('1.25'), cell('0.123', { number: 'percent' }), cell('42', { decimals: 9, number: 'currency' })]], align: grid.align }
  const selection = { ...all, bottom: 0 }
  const next = stepRangeDecimals(before, selection, 1)
  assert.deepEqual(next.rows[0].map(c => c.format.decimals), [3, 1, 10])
  assert.deepEqual(next.rows[0].map(c => c.format.number), ['number', 'percent', 'currency'])
  assert.deepEqual(next.rows[0].map(c => c.text), ['1.25', '0.123', '42'])
  assert.equal(stepRangeDecimals(before, selection, 1, new Set([0])), before)
  assert.ok(!isCellFormat({ number: 'number', decimals: -1 }))
  const html = gridHtml([['0.125']], [[{ number: 'percent', decimals: 1 }]])
  assert.match(html, /data-motion-value="0.125"/)
  assert.match(html, />12.5%<\/td>/)
})

test('删除线与下划线可叠加，文字溢出只跨越相邻空白格', () => {
  const format = { strike: true, underline: true, wrap: 'clip', vertical: 'middle', borders: 9 }
  assert.ok(isCellFormat(format))
  assert.equal(cellFormatStyle(format).textDecoration, 'underline line-through')
  assert.match(cellFormatCss(format), /vertical-align:middle;.*white-space:pre;overflow:hidden;.*border-left:/)
  const cells = [cell('长文本'), cell(''), cell(''), cell('已有数据'), cell('')]
  assert.equal(sheetOverflowWidth(cells, 0, [null, 200]), 'calc(100% + 200px + 1 * var(--sheet-default-column-width))')
  assert.equal(sheetOverflowWidth(cells, 0, [], 1), '100%')
  assert.equal(sheetOverflowWidth([cell('a'), { ...cell(''), options: ['a'] }], 0), '100%')
})
