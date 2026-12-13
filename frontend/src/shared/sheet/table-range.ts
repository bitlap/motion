import { commonCellFormat, patchCellFormat, type CellFormat, type CellFormatPatch } from '../data/cell-format'
import { shiftSheetFilters } from './sheet-tools'
import { sheetSizeLimits, type SheetAxis } from './sheet-dimensions'
import { spliceSheetStructure } from './sheet-structure'
import { emptyTableCell, plainTableCell, type MarkdownTable } from '../editor/text/markdown-input'

export type CellPosition = { row: number; column: number }
export type CellRange = { anchor: CellPosition; end: CellPosition }
export type TableBounds = { top: number; bottom: number; left: number; right: number }

function storeAxisSizes(table: MarkdownTable, axis: SheetAxis, sizes: (number | null)[]): MarkdownTable {
  while (sizes.length && sizes[sizes.length - 1] === null) sizes.pop()
  const key = axis === 'row' ? 'rowHeights' : 'columnWidths'
  const next = { ...table }
  if (sizes.length) next[key] = sizes
  else delete next[key]
  return next
}

export function resizeSheetAxis(table: MarkdownTable, axis: SheetAxis, index: number, size: number | null) {
  const length = axis === 'row' ? table.rows.length : table.align.length
  if (!Number.isInteger(index) || index < 0 || index >= length || (size !== null && !Number.isFinite(size))) return table
  const current = axis === 'row' ? table.rowHeights : table.columnWidths
  const { min, max } = sheetSizeLimits[axis]
  const px = size === null ? null : Math.max(min, Math.min(max, Math.round(size)))
  if ((current?.[index] ?? null) === px) return table
  const sizes = current?.slice() ?? []
  while (sizes.length < index) sizes.push(null)
  sizes[index] = px
  return storeAxisSizes(table, axis, sizes)
}

export function spliceTableAxis(table: MarkdownTable, axis: SheetAxis, at: number, deleteCount: number, insertCount: number) {
  const length = axis === 'row' ? table.rows.length : table.align.length
  if (at < 0 || at + deleteCount > length || length - deleteCount + insertCount < 1 || (!insertCount && !deleteCount)) return table
  const after = at + deleteCount
  let next: MarkdownTable
  if (axis === 'row') {
    const added = Array.from({ length: insertCount }, () => Array(table.align.length).fill(emptyTableCell))
    next = { ...table, rows: table.rows.slice(0, at).concat(added, table.rows.slice(after)) }
  } else {
    const cells = Array(insertCount).fill(emptyTableCell)
    next = { ...table,
      rows: table.rows.map(row => row.slice(0, at).concat(cells, row.slice(after))),
      align: table.align.slice(0, at).concat(Array(insertCount).fill(null), table.align.slice(after)),
    }
  }
  next = spliceSheetStructure(next, axis, at, deleteCount, insertCount)
  next = shiftSheetFilters(next, axis, at, deleteCount, insertCount)
  const sizes = axis === 'row' ? table.rowHeights : table.columnWidths
  if (!sizes || at >= sizes.length) return next
  return storeAxisSizes(next, axis, sizes.slice(0, at).concat(Array(insertCount).fill(null), sizes.slice(after)))
}

export function clampCell(cell: CellPosition, height: number, width: number): CellPosition {
  return { row: Math.max(0, Math.min(cell.row, height - 1)), column: Math.max(0, Math.min(cell.column, width - 1)) }
}

export function rangeBounds({ anchor, end }: CellRange): TableBounds {
  return {
    top: Math.min(anchor.row, end.row), bottom: Math.max(anchor.row, end.row),
    left: Math.min(anchor.column, end.column), right: Math.max(anchor.column, end.column),
  }
}

export function rangeText(table: MarkdownTable, { top, bottom, left, right }: TableBounds, hidden?: ReadonlySet<number>) {
  return table.rows.slice(top, bottom + 1).filter((_,i) => !hidden?.has(top+i)).map(row => row.slice(left, right + 1).map(cell => cell.text))
}

type TableCell = MarkdownTable['rows'][number][number]

function withFormat(cell: TableCell, format: CellFormat | undefined): TableCell {
  if (format === cell.format) return cell
  if (format) return { ...cell, format }
  const { format: _removed, ...plain } = cell
  return cell.source || cell.text || cell.condition || cell.options ? plain : emptyTableCell
}

export function plainCellWithFormat(text: string, format?: CellFormat, previous?: TableCell): TableCell {
  const cell = withFormat(text ? plainTableCell(text) : emptyTableCell, format)
  return previous?.condition || previous?.options ? { ...cell, condition: previous.condition, options: previous.options } : cell
}

export function selectedCellFormat(table: MarkdownTable, { top, bottom, left, right }: TableBounds, hidden?: ReadonlySet<number>) {
  const formats = new Set<CellFormat | undefined>()
  for (let r = top; r <= bottom; r++) {
    if (hidden?.has(r)) continue
    for (let c = left; c <= right; c++) formats.add(table.rows[r][c].format)
  }
  return commonCellFormat(formats)
}

export function formatRange(table: MarkdownTable, bounds: TableBounds, patch: CellFormatPatch | null, hidden?: ReadonlySet<number>): MarkdownTable {
  let rows = table.rows
  // A large selection usually shares just a few styles, including the default.
  const replacements = new Map<CellFormat | undefined, CellFormat | undefined>()
  for (let r = bounds.top; r <= bounds.bottom; r++) {
    if (hidden?.has(r)) continue
    const current = table.rows[r]
    let row = current
    for (let c = bounds.left; c <= bounds.right; c++) {
      const previous = current[c].format
      if (!replacements.has(previous)) replacements.set(previous, patchCellFormat(previous, patch))
      const format = replacements.get(previous)
      if (format === previous) continue
      if (row === current) row = current.slice()
      row[c] = withFormat(current[c], format)
    }
    if (row !== current) {
      if (rows === table.rows) rows = rows.slice()
      rows[r] = row
    }
  }
  return rows === table.rows ? table : { ...table, rows }
}

export function clearRange(table: MarkdownTable, bounds: TableBounds, clearFormat = false, hidden?: ReadonlySet<number>): MarkdownTable {
  const rows = table.rows.slice()
  for (let r = bounds.top; r <= bounds.bottom; r++) {
    if (hidden?.has(r)) continue
    rows[r] = rows[r].slice()
    for (let c = bounds.left; c <= bounds.right; c++) {
      rows[r][c] = plainCellWithFormat('', clearFormat ? undefined : rows[r][c].format, rows[r][c])
    }
  }
  return { ...table, rows }
}

// Tile a clipboard rectangle only when it fits the entire selection exactly.
export function pasteRange(table: MarkdownTable, bounds: TableBounds, values: string[][], formats?: (CellFormat | null)[][], hidden?: ReadonlySet<number>) {
  const height = values.length
  const width = values.reduce((max, row) => Math.max(max, row.length), 0)
  if (!width || !height) return
  let selectedHeight = bounds.bottom - bounds.top + 1
  if (hidden) for (const r of hidden) if (r >= bounds.top && r <= bounds.bottom) selectedHeight--
  if (!selectedHeight) return
  const selectedWidth = bounds.right - bounds.left + 1
  const tile = selectedHeight % height === 0 && selectedWidth % width === 0
  let bottom = bounds.top - 1
  const targetHeight = tile ? selectedHeight : height
  for (let count = 0; count < targetHeight;) {
    bottom++
    if (!hidden?.has(bottom)) count++
  }
  const right = bounds.left + (tile ? selectedWidth : width) - 1
  const columns = Math.max(right + 1, table.align.length)
  const align = columns === table.align.length ? table.align : [...table.align, ...Array(columns - table.align.length).fill(null)]
  const rows = table.rows.slice()
  let pastedRows = 0
  for (let r = 0; r <= Math.max(table.rows.length - 1, bottom); r++) {
    const current = table.rows[r]
    const inside = r >= bounds.top && r <= bottom && !hidden?.has(r)
    if (!inside && current?.length === columns) continue
    const row = current ? current.slice() : []
    while (row.length < columns) row.push(emptyTableCell)
    if (inside) {
      const sourceRow = pastedRows++ % height
      for (let c = bounds.left; c <= right; c++) {
        const sourceColumn = (c - bounds.left) % width
        const format = formats ? formats[sourceRow]?.[sourceColumn] ?? undefined : row[c].format
        row[c] = plainCellWithFormat(values[sourceRow][sourceColumn] ?? '', format, row[c])
      }
    }
    rows[r] = row
  }
  return { table: { ...table, rows, align }, end: { row: bottom, column: right } }
}
