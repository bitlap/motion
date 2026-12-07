import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from '../i18n'
import { emptyTableCell, plainTableCell, writeMarkdownTable, type MarkdownTable } from './markdown-input'

export function TableBlock({ table, focus, change }: {
  table: MarkdownTable; focus: boolean; change: (source: string, cell?: string) => void
}) {
  const t = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  const pending = useRef<{ row: number; column: number }>(undefined)
  const { rows, align } = table

  function cellInput(row: number, column: number) {
    return root.current?.querySelector<HTMLInputElement>(`[data-row="${row}"][data-column="${column}"]`)
  }

  useLayoutEffect(() => {
    if (focus) {
      const first = cellInput(0, 0)
      first?.focus({ preventScroll: true })
      first?.select()
    }
  }, [focus])

  useLayoutEffect(() => {
    const target = pending.current
    if (!target) return
    pending.current = undefined
    cellInput(target.row, target.column)?.focus()
  }, [rows.length, align.length])

  function editKeys(event: KeyboardEvent<HTMLInputElement>, row: number, column: number) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
    event.preventDefault()
    const next = cellInput(row + (event.shiftKey ? -1 : 1), column)
    if (next) next.focus()
    else event.currentTarget.blur()
  }

  function renderRow(row: typeof rows[number], rowIndex: number) {
    const Cell = rowIndex === 0 ? 'th' : 'td'
    return <tr key={rowIndex}>{row.map((cell, column) => <Cell key={column} scope={rowIndex === 0 ? 'col' : undefined}>
      <input className="table-cell-input" value={cell.text} data-row={rowIndex} data-column={column}
        style={{ textAlign: align[column] ?? undefined }}
        aria-label={rowIndex === 0 ? t('表头，第 {0} 列', column + 1) : t('第 {0} 行，第 {1} 列', rowIndex, column + 1)}
        onKeyDown={event => editKeys(event, rowIndex, column)}
        onChange={event => {
          const next = rows.slice()
          next[rowIndex] = row.slice()
          next[rowIndex][column] = plainTableCell(event.target.value)
          change(writeMarkdownTable({ rows: next, align }), `${rowIndex}:${column}`)
        }} />
    </Cell>)}</tr>
  }

  return <div ref={root} className="table-block">
    <div className="table-block-scroll">
      <table aria-label={t('表格')}>
        <thead>{renderRow(rows[0], 0)}</thead>
        <tbody>{rows.slice(1).map((row, index) => renderRow(row, index + 1))}</tbody>
      </table>
    </div>
    <div className="table-block-actions">
      <button type="button" onClick={() => {
        pending.current = { row: rows.length, column: 0 }
        change(writeMarkdownTable({ rows: [...rows, align.map(() => emptyTableCell)], align }))
      }}><Plus size={13} aria-hidden="true" />{t('添加行')}</button>
      <button type="button" onClick={() => {
        pending.current = { row: 0, column: align.length }
        change(writeMarkdownTable({ rows: rows.map(row => [...row, emptyTableCell]), align: [...align, null] }))
      }}><Plus size={13} aria-hidden="true" />{t('添加列')}</button>
    </div>
  </div>
}
