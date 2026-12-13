import { borderSides, decimalPlaces, maxDecimalPlaces, patchCellFormat, type CellFormatPatch } from '../data/cell-format'
import type { MarkdownTable } from '../editor/text/markdown-input'
import type { TableBounds } from './table-range'

type Cell = MarkdownTable['rows'][number][number]
export type SheetBorderPreset = 'all' | 'outside' | 'clear'

function patchCells(table: MarkdownTable, bounds: TableBounds,
  patch: (cell: Cell, row: number, column: number) => CellFormatPatch, hidden?: ReadonlySet<number>) {
  let rows = table.rows
  for (let r = bounds.top; r <= bounds.bottom; r++) {
    if (hidden?.has(r)) continue
    const original = table.rows[r]
    let row = original
    for (let c = bounds.left; c <= bounds.right; c++) {
      const cell = original[c]
      const format = patchCellFormat(cell.format, patch(cell, r, c))
      if (format === cell.format) continue
      if (row === original) row = original.slice()
      const next = { ...cell, format }
      if (!format) delete next.format
      row[c] = next
    }
    if (row !== original) {
      if (rows === table.rows) rows = rows.slice()
      rows[r] = row
    }
  }
  return rows === table.rows ? table : { ...table, rows }
}

export function setRangeBorders(table: MarkdownTable, bounds: TableBounds, preset: SheetBorderPreset, hidden?: ReadonlySet<number>) {
  let first = bounds.top, last = bounds.bottom
  while (first <= last && hidden?.has(first)) first++
  while (last >= first && hidden?.has(last)) last--
  return patchCells(table, bounds, (_, row, column) => {
    if (preset === 'clear') return { borders: null }
    if (preset === 'all') return { borders: 15 }
    const mask = (row === first ? borderSides.top : 0) | (column === bounds.right ? borderSides.right : 0) |
      (row === last ? borderSides.bottom : 0) | (column === bounds.left ? borderSides.left : 0)
    return { borders: mask || null }
  }, hidden)
}

export function stepRangeDecimals(table: MarkdownTable, bounds: TableBounds, step: 1 | -1, hidden?: ReadonlySet<number>) {
  return patchCells(table, bounds, cell => {
    const kind = cell.format?.number
    return {
      number: kind === 'percent' || kind === 'currency' ? kind : 'number',
      decimals: Math.max(0, Math.min(maxDecimalPlaces, decimalPlaces(cell.text, cell.format) + step)),
    }
  }, hidden)
}

/** Empty neighboring columns may display overflow until another value or a colored cell. */
export function sheetOverflowWidth(cells: Cell[], column: number, columnWidths?: (number | null)[], stopAt = cells.length) {
  if (!cells[column].text) return '100%'
  let fixed = 0, automatic = 0
  for (let c = column + 1; c < stopAt; c++) {
    const cell = cells[c]
    if (cell.text || cell.format?.fill || cell.format?.borders || cell.condition || cell.options?.length) break
    const width = columnWidths?.[c]
    if (width == null) automatic++
    else fixed += width
  }
  return fixed || automatic ? `calc(100% + ${fixed}px + ${automatic} * var(--sheet-default-column-width))` : '100%'
}
