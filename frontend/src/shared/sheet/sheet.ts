import { emptyTableCell, plainTableCell, readMarkdownTable, writeMarkdownTable, type MarkdownTable } from '../editor/text/markdown-input'
import { block, type Block, type SheetCell, type SheetData } from '../data/model'

type TableRow = MarkdownTable['rows'][number]

// 导入时按补齐后的矩形计算，避免稀疏表展开为过大的网格。
export const maxImportedSheetCells = 500_000

// 网格按行做不可变更新，复用仍在使用的行，避免一次编辑重新编码整张表。
const storedRows = new WeakMap<TableRow, SheetCell[]>()
const legacyTables = new WeakMap<Block, MarkdownTable | undefined>()
const tables = new WeakMap<SheetData, MarkdownTable>()

function storeRow(row: TableRow) {
  let stored = storedRows.get(row)
  if (!stored) {
    stored = row.map(cell => cell.source === cell.text && !cell.format && !cell.condition && !cell.options ? cell.text : cell)
    storedRows.set(row, stored)
  }
  return stored
}

export function readSheetTable(item?: Block): MarkdownTable | undefined {
  if (!item || item.kind !== 'markdown') return
  const data = item.sheetData
  if (!data) {
    if (!legacyTables.has(item)) legacyTables.set(item, readMarkdownTable(item.text))
    return legacyTables.get(item)
  }
  const cached = tables.get(data)
  if (cached) return cached
  const { version: _version, rows, ...layout } = data
  const table = {
    ...layout,
    rows: rows.map(stored => {
      const row = stored.map(cell => typeof cell === 'string' ? (cell ? { text: cell, source: cell } : emptyTableCell) : cell)
      storedRows.set(row, stored)
      return row
    }),
  }
  tables.set(data, table)
  return table
}

export function withSheetTable(item: Block, table: MarkdownTable): Block {
  const rows = item.sheetData && tables.get(item.sheetData)?.rows === table.rows
    ? item.sheetData.rows : table.rows.map(storeRow)
  const data: SheetData = { ...table, version: 1, rows }
  tables.set(data, table)
  return {
    ...item, kind: 'markdown', text: '', colors: undefined, sheetData: data,
  }
}

export function createSheetBlock(rows: string[][]): Block {
  const width = rows.reduce((columns, row) => Math.max(columns, row.length), 1)
  return withSheetTable(block('markdown'), {
    align: Array(width).fill(null),
    rows: (rows.length ? rows : [[]]).map(row =>
      Array.from({ length: width }, (_, col) => row[col] ? plainTableCell(row[col]) : emptyTableCell)),
  })
}

export function sheetValues(item?: Block): string[][] | undefined {
  return readSheetTable(item)?.rows.map(row => row.map(cell => cell.text))
}

export function blockPlainText(item: Block) {
  if (item.kind === 'code' && item.codeTitle) return item.codeTitle + '\n' + item.text
  return item.sheetData
    ? item.sheetData.rows.map(row => row.map(cell => typeof cell === 'string' ? cell : cell.text).join('\t')).join('\n')
    : item.text
}

export function blockMarkdownSource(item: Block) {
  return item.sheetData ? writeMarkdownTable(readSheetTable(item)!) : item.text
}
