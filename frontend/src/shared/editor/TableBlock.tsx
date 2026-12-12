import { useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { Minus, Plus } from 'lucide-react'
import { useTranslation } from '../i18n'
import { emptyTableCell, plainTableCell, writeMarkdownTable, type MarkdownTable } from './markdown-input'

function columnName(column: number): string {
  const name = String.fromCharCode(65 + column % 26)
  return column < 26 ? name : columnName(Math.floor(column / 26) - 1) + name
}

export function TableBlock({ table, focus, focusEnd, change, sheet }: {
  table: MarkdownTable; focus: boolean; focusEnd?: boolean; change: (source: string, cell?: string) => void; sheet?: boolean
}) {
  const t = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  const pending = useRef<{ row: number; column: number }>(undefined)
  const [selected, setSelected] = useState<{ row: number; column: number }>()
  const { rows, align } = table

  function cellInput(row: number, column: number) {
    return root.current?.querySelector<HTMLInputElement>(`[data-row="${row}"][data-column="${column}"]`)
  }

  useLayoutEffect(() => {
    if (!focus || (!focusEnd && root.current?.contains(document.activeElement))) return
    const cell = focusEnd ? cellInput(rows.length - 1, align.length - 1) : cellInput(0, 0)
    if (!cell) return
    cell.focus({ preventScroll: true })
    if (focusEnd) cell.setSelectionRange(cell.value.length, cell.value.length)
    else cell.select()
  }, [focus, focusEnd])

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

  function pasteCells(event: ClipboardEvent<HTMLInputElement>, row: number, column: number) {
    const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\n$/, '')
    if (!/[\t\n]/.test(text)) return
    event.preventDefault()
    const cells = text.split('\n').map(line => line.split('\t'))
    const width = cells.reduce((size, line) => Math.max(size, column + line.length), align.length)
    const height = Math.max(rows.length, row + cells.length)
    const next = Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => {
      const pasted = cells[r - row]?.[c - column]
      return pasted === undefined ? rows[r]?.[c] ?? emptyTableCell : plainTableCell(pasted)
    }))
    change(writeMarkdownTable({ rows: next, align: Array.from({ length: width }, (_, c) => align[c] ?? null) }))
  }

  function renderRow(row: typeof rows[number], rowIndex: number) {
    const header = !sheet && rowIndex === 0
    const Cell = header ? 'th' : 'td'
    return <tr key={rowIndex}>
      {sheet && <th className="sheet-coordinate" scope="row" data-selected={selected?.row === rowIndex || undefined}>{rowIndex + 1}</th>}
      {row.map((cell, column) => <Cell key={column} scope={header ? 'col' : undefined}>
      <input className="table-cell-input" value={cell.text} data-row={rowIndex} data-column={column}
        style={{ textAlign: align[column] ?? undefined }}
        aria-label={header ? t('表头，第 {0} 列', column + 1) : t('第 {0} 行，第 {1} 列', rowIndex + (sheet ? 1 : 0), column + 1)}
        onFocus={() => setSelected({ row: rowIndex, column })}
        onPaste={event => pasteCells(event, rowIndex, column)}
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
        <thead>{sheet ? <tr><th className="sheet-coordinate" />
          {align.map((_, column) => <th key={column} scope="col" className="sheet-coordinate"
            data-selected={selected?.column === column || undefined}>{columnName(column)}</th>)}</tr> : renderRow(rows[0], 0)}</thead>
        <tbody>{sheet ? rows.map(renderRow) : rows.slice(1).map((row, index) => renderRow(row, index + 1))}</tbody>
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
      <button type="button" disabled={!selected || (!sheet && selected.row === 0) || rows.length < 2 || selected.row >= rows.length} onClick={() => {
        if (!selected) return
        pending.current = { ...selected, row: Math.min(selected.row, rows.length - 2) }
        change(writeMarkdownTable({ rows: rows.filter((_, row) => row !== selected.row), align }))
      }}><Minus size={13} aria-hidden="true" />{t('删除选中行')}</button>
      <button type="button" disabled={!selected || align.length < 2 || selected.column >= align.length} onClick={() => {
        if (!selected) return
        pending.current = { ...selected, column: Math.min(selected.column, align.length - 2) }
        change(writeMarkdownTable({ rows: rows.map(row => row.filter((_, column) => column !== selected.column)),
          align: align.filter((_, column) => column !== selected.column) }))
      }}><Minus size={13} aria-hidden="true" />{t('删除选中列')}</button>
    </div>
  </div>
}
