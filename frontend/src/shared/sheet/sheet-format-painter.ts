import type { CellFormat } from '../data/cell-format'
import type { MarkdownTable } from '../editor/text/markdown-input'
import type { TableBounds } from './table-range'

export type FormatSample = (CellFormat | undefined)[][]

export function sampleFormats(table: MarkdownTable, bounds: TableBounds, hidden?: ReadonlySet<number>): FormatSample {
  const sample: FormatSample = []
  for (let row = bounds.top; row <= bounds.bottom; row++) {
    if (!hidden?.has(row)) sample.push(table.rows[row].slice(bounds.left, bounds.right + 1).map(cell => cell.format))
  }
  return sample
}

export function paintFormats(table: MarkdownTable, bounds: TableBounds, sample: FormatSample, hidden?: ReadonlySet<number>) {
  if (!sample.length || !sample[0].length) return table
  const single = bounds.top === bounds.bottom && bounds.left === bounds.right
  const right = single ? Math.min(table.align.length - 1, bounds.left + sample[0].length - 1) : bounds.right
  let rows = table.rows
  let visibleRow = 0
  for (let r = bounds.top; r < rows.length && (single ? visibleRow < sample.length : r <= bounds.bottom); r++) {
    if (hidden?.has(r)) continue
    const pattern = sample[visibleRow++ % sample.length]
    const original = table.rows[r]
    let row = original
    for (let c = bounds.left; c <= right; c++) {
      const format = pattern[(c - bounds.left) % pattern.length]
      const cell = original[c]
      if (cell.format === format) continue
      if (row === original) row = original.slice()
      const next = { ...cell }
      if (format) next.format = format
      else delete next.format
      row[c] = next
    }
    if (row === original) continue
    if (rows === table.rows) rows = table.rows.slice()
    rows[r] = row
  }
  return rows === table.rows ? table : { ...table, rows }
}
