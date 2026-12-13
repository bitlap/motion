import type { RichSheetCell, SheetCondition } from '../data/model'
import type { MarkdownTable } from '../editor/text/markdown-input'
import type { TableBounds } from './table-range'
import type { SheetAxis } from './sheet-dimensions'

export function validSheetFilters(filters: unknown, width: number) {
  return filters === undefined || Array.isArray(filters) && filters.every(f => f && Number.isInteger(f.column) &&
    f.column >= 0 && f.column < width && typeof f.query === 'string')
}

export function validCellRules(cell: RichSheetCell) {
  return (cell.condition === undefined || cell.condition !== null &&
    ['contains', 'equals', 'greater', 'less'].includes(cell.condition.operator) &&
    typeof cell.condition.value === 'string' && /^#[0-9a-f]{6}$/i.test(cell.condition.fill)) &&
    (cell.options === undefined || Array.isArray(cell.options) && cell.options.every(o => typeof o === 'string' && o.length > 0))
}

export function conditionMatches(text: string, condition: SheetCondition) {
  const value = condition.value
  switch (condition.operator) {
    case 'contains': return text.toLowerCase().includes(value.toLowerCase())
    case 'equals': return text.toLowerCase() === value.toLowerCase()
    default: {
      const a = Number(text), b = Number(value)
      if (!text.trim() || !value.trim() || !Number.isFinite(a) || !Number.isFinite(b)) return false
      return condition.operator === 'greater' ? a > b : a < b
    }
  }
}

export function hiddenSheetRows(table: MarkdownTable): ReadonlySet<number> {
  const hidden = new Set<number>()
  if (!table.filters?.length) return hidden
  const filters = table.filters.map(({column, query}) => ({column, query: query.toLowerCase()}))
  for (let r = 1; r < table.rows.length; r++) {
    if (filters.some(f => !table.rows[r][f.column].text.toLowerCase().includes(f.query))) hidden.add(r)
  }
  // A rowspan must remain contiguous. Linked vertical merges share visibility
  // even when they are in different columns.
  const spans = (table.merges ?? []).filter(m => m.bottom > m.top).sort((a,b) => a.top - b.top)
  for (let i = 0; i < spans.length;) {
    const { top } = spans[i]
    let bottom = spans[i++].bottom
    while (i < spans.length && spans[i].top <= bottom) bottom = Math.max(bottom, spans[i++].bottom)
    let show = false
    for (let r = top; r <= bottom && !show; r++) show = !hidden.has(r)
    if (show) for (let r = top; r <= bottom; r++) hidden.delete(r)
  }
  return hidden
}

export function setSheetFilter(table: MarkdownTable, column: number, query: string) {
  const filters = (table.filters ?? []).filter(f => f.column !== column)
  if (query.trim()) filters.push({column, query: query.trim()})
  return { ...table, filters: filters.length ? filters : undefined }
}

export function shiftSheetFilters(table: MarkdownTable, axis: SheetAxis, at: number, removed: number, added: number) {
  if (axis !== 'column' || !table.filters?.length) return table
  const filters = table.filters.filter(f => f.column < at || f.column >= at + removed)
    .map(f => f.column < at ? f : {...f, column: f.column + added - removed})
  return { ...table, filters: filters.length ? filters : undefined }
}

// Row zero holds headings. The stable permutation also moves each record's row height and horizontal merges.
export function sortSheetRows(table: MarkdownTable, column: number, direction: 'asc' | 'desc') {
  if (!table.rows[0]?.[column] || table.merges?.some(m => m.top !== m.bottom)) return table
  const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const order = Array.from({ length: table.rows.length - 1 }, (_, i) => i + 1)
  order.sort((a, b) => {
    const left = table.rows[a][column].text.trim(), right = table.rows[b][column].text.trim()
    if (!left || !right) return Number(!left) - Number(!right)
    const n = Number(left), m = Number(right)
    const result = Number.isFinite(n) && Number.isFinite(m) ? n - m : compare.compare(left, right)
    return direction === 'asc' ? result : -result
  })
  order.unshift(0)
  if (order.every((r, i) => r === i)) return table
  const rowHeights = table.rowHeights && order.map(r => table.rowHeights?.[r] ?? null)
  while (rowHeights?.length && rowHeights.at(-1) == null) rowHeights.pop()
  const positions = new Map(order.map((r, i) => [r, i]))
  const merges = table.merges?.map(m => ({...m, top: positions.get(m.top)!, bottom: positions.get(m.bottom)!}))
  return { ...table, rows: order.map(r => table.rows[r]), rowHeights, merges }
}

export function applyCellRule(table: MarkdownTable, bounds: TableBounds, hidden: ReadonlySet<number>,
  rule: Pick<RichSheetCell, 'condition'> | Pick<RichSheetCell, 'options'>) {
  const rows = table.rows.slice()
  for (let r = bounds.top; r <= bounds.bottom; r++) {
    if (hidden.has(r)) continue
    const row = rows[r].slice()
    for (let c = bounds.left; c <= bounds.right; c++) row[c] = { ...row[c], ...rule }
    rows[r] = row
  }
  return { ...table, rows }
}
