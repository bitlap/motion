import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import { ChevronDown, Ellipsis, Grid2X2, Minus, Plus } from 'lucide-react'
import { writeDelimited } from '../data/archive/delimited'
import { cellFormatStyle, displayCellValue, type CellFormatPatch } from '../data/cell-format'
import { useTranslation } from '../i18n'
import { CellFormatTools } from '../ui/CellFormatTools'
import { conditionMatches, hiddenSheetRows } from './sheet-tools'
import { SheetDataTools } from './SheetDataTools'
import { expandMergedSelection, indexMerges, mergeAt, type SheetRect } from './sheet-structure'
import { SheetStructureTools, useFrozenOffsets } from './SheetStructureTools'
import { copiedMerges, pasteMerges, readCopiedMerges } from './sheet-merge-clipboard'
import { SheetCellMenu, type SheetMenuAction } from './SheetCellMenu'
import { SheetEditTools } from './SheetEditTools'
import { paintFormats, sampleFormats, type FormatSample } from './sheet-format-painter'
import { setRangeBorders, sheetOverflowWidth, stepRangeDecimals } from './sheet-formatting'
import { SheetResizeHandle, type SheetResizeAxis, type SheetResizeSession } from './SheetResizeHandle'
import type { MarkdownTable } from '../editor/text/markdown-input'
import { useSheetSizing } from './use-sheet-sizing'
import { clipboardFormats, gridHtml, readTableClipboard } from './table-clipboard'
import { clampCell, clearRange, formatRange, pasteRange, plainCellWithFormat, rangeBounds, rangeText, selectedCellFormat, spliceTableAxis, type CellPosition, type CellRange } from './table-range'
import './sheet-grid.css'

function columnName(column: number): string {
  const name = String.fromCharCode(65 + column % 26)
  return column < 26 ? name : columnName(Math.floor(column / 26) - 1) + name
}

const origin = { row: 0, column: 0 }

function positionOf(target: EventTarget | null): CellPosition | undefined {
  const cell = target instanceof Element ? target.closest<HTMLElement>('[data-row][data-column]') : null
  if (cell) return { row: Number(cell.dataset.row), column: Number(cell.dataset.column) }
}

function sameCell(a: CellPosition, b: CellPosition) {
  return a.row === b.row && a.column === b.column
}

type RowProps = {
  merges?: SheetRect[]; pinnedColumns: number; pinnedRow: boolean
  cells: MarkdownTable['rows'][number]; align: MarkdownTable['align']; index: number; sheet: boolean
  left: number; right: number; active: number; editing: boolean; tabColumn: number
  hidden: boolean; height?: number; resizeTab: boolean; columnWidths?: MarkdownTable['columnWidths']
  beginResize: (axis: SheetResizeAxis, index: number) => SheetResizeSession
  resetSize: (axis: SheetResizeAxis, index: number) => void
  edit?: (value: string) => void
}

const TableRow = memo(function TableRow({ cells, align, index, sheet, left, right, active, editing, tabColumn, edit,
  height, hidden, resizeTab, beginResize, resetSize, columnWidths, merges, pinnedColumns, pinnedRow }: RowProps) {
  const t = useTranslation()
  const header = !sheet && index === 0
  const Cell = header ? 'th' : 'td'
  return <tr hidden={hidden} data-pinned-row={pinnedRow || undefined} style={{
    '--sheet-cell-height': height == null ? undefined : `${height - 1}px`,
    '--sheet-pinned-top': pinnedRow ? `var(--sheet-top-${index})` : undefined,
  } as CSSProperties}>
    {sheet && <th className="sheet-coordinate" scope="row" data-selected={left >= 0 || undefined}>
      <button type="button" tabIndex={-1} data-select-row={index} aria-label={t('选择第 {0} 行', index + 1)}>{index + 1}</button>
      <SheetResizeHandle axis="row" index={index} size={height} tabIndex={resizeTab ? 0 : -1}
        onStart={beginResize} onReset={resetSize} />
    </th>}
    {cells.map((cell, column) => {
      const merged = mergeAt(merges, column)
      if (merged && (merged.top !== index || merged.left !== column)) return null
      const selected = column >= left && column <= right
      const isActive = column === active
      const label = header ? t('表头，第 {0} 列', column + 1) : t('第 {0} 行，第 {1} 列', index + (sheet ? 1 : 0), column + 1)
      const displayFormat = sheet && cell.condition && conditionMatches(cell.text, cell.condition)
        ? {...cell.format, fill: cell.condition.fill} : cell.format
      const style = sheet && displayFormat ? cellFormatStyle(displayFormat) : undefined
      let overflowWidth: string | undefined
      if (sheet && cell.text && cell.format?.wrap === 'overflow') {
        const nextMerge = merges?.find(rect => rect.left > column)
        const stopAt = Math.min(column < pinnedColumns ? pinnedColumns : cells.length, nextMerge?.left ?? cells.length)
        overflowWidth = merged ? '100%' : sheetOverflowWidth(cells, column, columnWidths, stopAt)
      }
      return <Cell key={column} role={header ? 'columnheader' : 'gridcell'} scope={header ? 'col' : undefined}
        rowSpan={merged ? merged.bottom - index + 1 : undefined} colSpan={merged ? merged.right - column + 1 : undefined}
        data-pinned-column={column < pinnedColumns || undefined}
        data-text-flow={sheet ? cell.format?.wrap : undefined} data-cell-vertical={sheet ? cell.format?.vertical : undefined}
        data-row={index} data-column={column} aria-selected={selected} aria-label={label}
        data-active={isActive || undefined} tabIndex={column === tabColumn && !isActive ? 0 : -1}
        style={{ ...style, insetInlineStart: column < pinnedColumns ? `var(--sheet-left-${column})` : undefined, textAlign: style?.textAlign ?? align[column] ?? undefined }}>
        <div className="table-cell-body" data-editing={isActive && editing || undefined}>
          <span className="table-cell-value" style={overflowWidth ? { maxWidth: overflowWidth } : undefined}>
            {sheet ? displayCellValue(cell.text, cell.format) : cell.text}
          </span>
          {sheet && cell.options?.length ? <label className="sheet-cell-options" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
            <ChevronDown size={13} aria-hidden="true" /><select aria-label={t('选择 {0} 的选项', label)} data-cell-options="" value={cell.text}>
              {!cell.options.includes(cell.text) && <option value={cell.text}>{cell.text}</option>}
              {cell.options.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          </label> : null}
          {isActive && <textarea aria-label={label} className="table-cell-input" rows={1} value={cell.text}
            spellCheck={editing} onChange={event => edit?.(event.currentTarget.value)} />}
        </div>
      </Cell>
    })}
  </tr>
})

type PickMode = 'cell' | 'row' | 'column' | 'all'
type FocusMode = 'select' | 'edit' | 'end'

export function TableBlock({ table, focus, focusEnd, change, sheet = false, undo, redo }: {
  table: MarkdownTable; focus: boolean; focusEnd?: boolean; change: (table: MarkdownTable, cell?: string) => void; sheet?: boolean
  undo?: () => void; redo?: () => void
}) {
  const t = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLTableElement>(null)
  const { gridStyle, beginResize, resetSize } = useSheetSizing(gridRef, table, change)
  const pendingFocus = useRef<FocusMode | undefined>(undefined)
  const revealSelection = useRef(false)
  const touchTap = useRef(false)
  const drag = useRef<{ id: number; mode: PickMode; anchor: CellPosition; last: CellPosition }>(undefined)
  const scrollFrame = useRef(0)
  const [selection, setSelection] = useState<CellRange>()
  const [editing, setEditing] = useState(false)
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number }>()
  const [brush, setBrush] = useState<FormatSample>()
  const { rows, align } = table
  const height = rows.length, width = align.length
  const mergedRows = useMemo(() => indexMerges(table.merges), [table.merges])
  const pinnedRows = table.frozenRows ?? 0, pinnedColumns = table.frozenColumns ?? 0
  useFrozenOffsets(gridRef, pinnedRows, pinnedColumns, height, width)
  function mergeOrigin(at: CellPosition) {
    const merged = mergeAt(mergedRows.get(at.row), at.column)
    return merged ? { row: merged.top, column: merged.left } : at
  }
  const hiddenRows = useMemo(() => hiddenSheetRows(table), [table.filters, table.merges, rows])
  // Let a person finish editing a value that no longer matches the filter.
  const displayedHidden = useMemo(() => {
    if (!editing || !selection || !hiddenRows.has(selection.anchor.row)) return hiddenRows
    const hidden = new Set(hiddenRows)
    hidden.delete(selection.anchor.row)
    return hidden
  }, [hiddenRows, editing, selection?.anchor.row])
  function visibleAt(cell: CellPosition, direction = 1): CellPosition {
    let row = cell.row
    while (displayedHidden.has(row)) row += direction
    if (row < 0 || row >= height) {
      row = cell.row
      while (displayedHidden.has(row)) row -= direction
    }
    return row === cell.row ? cell : {...cell, row}
  }
  // Undo can restore fewer rows or columns while the grid retains focus.
  const anchor = mergeOrigin(visibleAt(clampCell(selection?.anchor ?? origin, height, width)))
  const end = visibleAt(clampCell(selection?.end ?? origin, height, width))
  const bounds = useMemo(() => expandMergedSelection(rangeBounds({ anchor, end }), table.merges),
    [anchor.row, anchor.column, end.row, end.column, table.merges])
  const activeMerge = mergeAt(mergedRows.get(anchor.row), anchor.column)
  const selectedMerge = activeMerge && activeMerge.top === bounds.top && activeMerge.left === bounds.left &&
    activeMerge.bottom === bounds.bottom && activeMerge.right === bounds.right
  const formatState = useMemo(() => sheet && selection ? selectedCellFormat(table, bounds, hiddenRows) : undefined,
    [sheet, selection, table, hiddenRows])
  const input = () => root.current?.querySelector<HTMLTextAreaElement>('.table-cell-input')

  function applyFormat(patch: CellFormatPatch | null) {
    if (!sheet || !selection) return
    const next = formatRange(table, bounds, patch, hiddenRows)
    if (next !== table) change(next)
  }

  function togglePainter() {
    if (brush) { setBrush(undefined); return }
    if (!selection) return
    const sample = sampleFormats(table, bounds, hiddenRows)
    if (!sample.length) return
    setBrush(sample)
    setEditing(false)
    input()?.focus({ preventScroll: true })
  }

  function paint(target: typeof bounds) {
    if (!brush) return
    const next = paintFormats(table, target, brush, hiddenRows)
    setBrush(undefined)
    if (next !== table) change(next)
  }

  function select(at: CellPosition, to = at, mode: FocusMode = 'select') {
    pendingFocus.current = mode
    setEditing(mode !== 'select')
    setSelection({ anchor: at, end: to })
  }

  useLayoutEffect(() => {
    if (!focus || (!focusEnd && root.current?.contains(document.activeElement))) return
    const target = focusEnd ? { row: height - 1, column: width - 1 } : origin
    select(target, target, focusEnd ? 'end' : 'select')
  }, [focus, focusEnd])

  useLayoutEffect(() => {
    const mode = pendingFocus.current
    const field = input()
    if (!mode || !field) return
    pendingFocus.current = undefined
    field.focus({ preventScroll: true })
    if (mode === 'select') field.select()
    else field.setSelectionRange(field.value.length, field.value.length)
    if (revealSelection.current) {
      revealSelection.current = false
      field.closest('td')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  })

  function selectAxis(mode: PickMode, start: CellPosition, last: CellPosition) {
    if (mode === 'all') select(origin, { row: height - 1, column: width - 1 })
    else if (mode === 'row') select({ row: start.row, column: 0 }, { row: last.row, column: width - 1 })
    else if (mode === 'column') select({ row: 0, column: start.column }, { row: height - 1, column: last.column })
    else select(start, last)
  }

  function pick(target: EventTarget | null) {
    const handle = target instanceof Element ? target.closest<HTMLElement>('[data-select-row],[data-select-column],[data-select-all]') : null
    if (handle?.dataset.selectRow !== undefined) return { mode: 'row' as const, at: { row: Number(handle.dataset.selectRow), column: 0 } }
    if (handle?.dataset.selectColumn !== undefined) return { mode: 'column' as const, at: { row: 0, column: Number(handle.dataset.selectColumn) } }
    if (handle) return { mode: 'all' as const, at: origin }
    const at = positionOf(target)
    if (at) return { mode: 'cell' as const, at }
  }

  function openCellMenu(at: CellPosition, x: number, y: number) {
    stopDrag()
    setBrush(undefined)
    pendingFocus.current = undefined
    setEditing(false)
    if (!selection || at.row < bounds.top || at.row > bounds.bottom || at.column < bounds.left || at.column > bounds.right) {
      setSelection({ anchor: at, end: at })
    }
    setMenuPoint({ x, y })
  }

  function closeCellMenu(restoreFocus: boolean) {
    setMenuPoint(undefined)
    if (restoreFocus) input()?.focus({ preventScroll: true })
  }

  function pointerDown(event: PointerEvent<HTMLTableElement>) {
    touchTap.current = event.pointerType === 'touch'
    const secondary = event.button === 2 || (event.button === 0 && event.ctrlKey && /Mac/i.test(navigator.platform))
    if (sheet && secondary && positionOf(event.target)) {
      // WebKit can focus the clicked cell before contextmenu, losing the range.
      event.preventDefault()
      return
    }
    if (event.button !== 0 || touchTap.current) return
    const hit = pick(event.target)
    if (!hit || (editing && event.target === input() && !event.shiftKey)) return
    event.preventDefault()
    const start = event.shiftKey && selection ? anchor : hit.at
    if (!brush && event.detail >= 2 && hit.mode === 'cell') { select(hit.at, hit.at, 'edit'); return }
    selectAxis(hit.mode, start, hit.at)
    drag.current = { id: event.pointerId, mode: hit.mode, anchor: start, last: hit.at }
    const cell = (event.target as Element).closest('th,td')
    cell?.setPointerCapture(event.pointerId)
  }

  function stopDrag() {
    drag.current = undefined
    cancelAnimationFrame(scrollFrame.current)
  }

  function finishDrag() {
    if (brush && drag.current) paint(bounds)
    stopDrag()
  }

  useEffect(() => stopDrag, [])

  function pointerMove(event: PointerEvent<HTMLTableElement>) {
    const gesture = drag.current
    if (!gesture || gesture.id !== event.pointerId) return
    const grid = event.currentTarget
    const scroller = grid.parentElement!
    const page = grid.closest<HTMLElement>('.workspace-body')
    const verticalScroller = sheet ? scroller : page
    const frozenHeight = sheet && gesture.mode !== 'column' ? grid.tHead?.offsetHeight ?? 0 : 0
    const frozenWidth = sheet && gesture.mode !== 'row' ? grid.tHead?.rows[0]?.cells[0]?.offsetWidth ?? 0 : 0
    const { clientX, clientY } = event
    cancelAnimationFrame(scrollFrame.current)
    function extend() {
      if (!gesture || drag.current !== gesture) return
      const box = scroller.getBoundingClientRect()
      const viewport = page?.getBoundingClientRect()
      const top = Math.max(0, box.top + frozenHeight, viewport?.top ?? 0)
      const bottom = Math.min(innerHeight, box.top + scroller.clientHeight, viewport?.bottom ?? innerHeight)
      if (bottom <= top) return
      const x = Math.max(box.left + frozenWidth + 2, Math.min(clientX, box.left + scroller.clientWidth - 2))
      const y = Math.max(top + 2, Math.min(clientY, bottom - 2))
      const hovered = document.elementFromPoint(x, y)
      const hit = hovered && grid.contains(hovered) ? pick(hovered) : undefined
      if (hit && !sameCell(hit.at, gesture.last)) {
        gesture.last = hit.at
        selectAxis(gesture.mode, gesture.anchor, hit.at)
      }
      const left = scroller.scrollLeft, scrollTop = verticalScroller?.scrollTop
      if (clientX !== x) scroller.scrollLeft += Math.sign(clientX - x) * 16
      if (verticalScroller && clientY !== y && (sheet || box.top < top || box.bottom > bottom)) {
        verticalScroller.scrollTop += Math.sign(clientY - y) * 16
      }
      if (scroller.scrollLeft !== left || verticalScroller?.scrollTop !== scrollTop) scrollFrame.current = requestAnimationFrame(extend)
    }
    extend()
  }

  function move(at: CellPosition, expand: boolean) {
    const to = mergeOrigin(visibleAt(clampCell(at, height, width), at.row < (expand ? end : anchor).row ? -1 : 1))
    select(expand ? anchor : to, to)
    root.current?.querySelector<HTMLElement>(`[data-row="${to.row}"][data-column="${to.column}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  function edit(value: string) {
    setEditing(true)
    if (!sameCell(anchor, end)) setSelection({ anchor, end: anchor })
    const next = rows.slice()
    next[anchor.row] = rows[anchor.row].slice()
    next[anchor.row][anchor.column] = plainCellWithFormat(value, rows[anchor.row][anchor.column].format, rows[anchor.row][anchor.column])
    change({ ...table, rows: next }, `${anchor.row}:${anchor.column}`)
  }

  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || !event.currentTarget.contains(event.target as Node)) return
    const inCell = event.target === input()
    if (!inCell && !(event.target instanceof Element && event.target.closest('.sheet-toolbar'))) return
    const { key, shiftKey, metaKey, ctrlKey, altKey } = event
    if (brush && (key === 'Escape' || (inCell && key === 'Enter'))) {
      event.preventDefault()
      event.stopPropagation()
      if (key === 'Escape') setBrush(undefined)
      else paint(bounds)
      return
    }
    if (sheet && inCell && (key === 'ContextMenu' || (shiftKey && key === 'F10'))) {
      event.preventDefault()
      event.stopPropagation()
      const rect = input()!.getBoundingClientRect()
      openCellMenu(anchor, rect.left + 12, rect.bottom)
      return
    }
    if (formatState && (metaKey || ctrlKey) && !shiftKey && !altKey) {
      const shortcut = key.toLowerCase()
      const property = shortcut === 'b' ? 'bold' : shortcut === 'i' ? 'italic' : shortcut === 'u' ? 'underline' : undefined
      if (property) {
        event.preventDefault()
        event.stopPropagation()
        applyFormat({ [property]: !formatState.format[property] || formatState.mixed.has(property) })
        return
      }
    }
    if (!inCell) return
    if (key === 'Escape') { event.preventDefault(); select(anchor); return }
    if (key === 'F2') { event.preventDefault(); select(anchor, anchor, 'edit'); return }
    if (key === 'Enter' && altKey) {
      event.preventDefault()
      const field = input()!
      const start = editing ? field.selectionStart : field.value.length
      const finish = editing ? field.selectionEnd : field.value.length
      field.setRangeText('\n', start, finish, 'end')
      edit(field.value)
      return
    }
    if (key === 'Enter' || key === 'Tab') {
      const step = shiftKey ? -1 : 1
      let n = anchor.row * width + anchor.column + step
      if (key === 'Tab') while (n >= 0 && n < height * width) {
        const row = Math.floor(n / width), column = n % width
        if (hiddenRows.has(row)) { n = step > 0 ? (row + 1) * width : row * width - 1; continue }
        const range = mergeAt(mergedRows.get(row), column)
        if (!range || (row === range.top && column === range.left)) break
        n = row * width + (step > 0 ? range.right + 1 : row === range.top ? range.left : range.left - 1)
      }
      if (key === 'Tab' && (n < 0 || n >= height * width)) {
        setEditing(false)
        return
      }
      event.preventDefault()
      const current = mergeAt(mergedRows.get(anchor.row), anchor.column)
      move(key === 'Tab' ? { row: Math.floor(n / width), column: n % width }
        : { ...anchor, row: (step > 0 ? current?.bottom ?? anchor.row : anchor.row) + step }, false)
      return
    }
    if (editing) return
    if (key === ' ' && (shiftKey || ctrlKey)) {
      event.preventDefault()
      selectAxis(shiftKey ? 'row' : 'column', anchor, end)
      return
    }
    if ((metaKey || ctrlKey) && key.toLowerCase() === 'a') {
      event.preventDefault(); selectAxis('all', origin, origin); return
    }
    if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault()
      change(clearRange(table, selectedMerge ? rangeBounds({ anchor, end: anchor }) : bounds, false, hiddenRows))
      return
    }
    const at = shiftKey ? end : anchor
    const merged = mergeAt(mergedRows.get(at.row), at.column)
    const jump = metaKey || ctrlKey
    let next: CellPosition
    switch (key) {
      case 'ArrowUp': next = { ...at, row: jump ? 0 : (merged?.top ?? at.row) - 1 }; break
      case 'ArrowDown': next = { ...at, row: jump ? height - 1 : (merged?.bottom ?? at.row) + 1 }; break
      case 'ArrowLeft': next = { ...at, column: jump ? 0 : (merged?.left ?? at.column) - 1 }; break
      case 'ArrowRight': next = { ...at, column: jump ? width - 1 : (merged?.right ?? at.column) + 1 }; break
      default: return
    }
    event.preventDefault()
    move(next, shiftKey)
  }

  function gridClipboard(event: ClipboardEvent<HTMLDivElement>) {
    // The color dialog uses a portal. A hex input there has its own clipboard.
    return !editing && event.target instanceof Element && event.currentTarget.contains(event.target) &&
      !!event.target.closest('table, .sheet-toolbar')
  }

  function copy(event: ClipboardEvent<HTMLDivElement>, cut: boolean) {
    if (!selection || !gridClipboard(event)) return
    const grid = rangeText(table, bounds, hiddenRows)
    event.preventDefault()
    event.clipboardData.setData('text/plain', writeDelimited(grid, '\t'))
    const formats = sheet ? rows.slice(bounds.top, bounds.bottom + 1).filter((_,i) => !hiddenRows.has(bounds.top+i))
      .map(row => row.slice(bounds.left, bounds.right + 1).map(cell => cell.format ?? null)) : undefined
    const merges = sheet ? copiedMerges(table, bounds, hiddenRows) : undefined
    event.clipboardData.setData('text/html', gridHtml(grid, formats, merges))
    if (cut) change(pasteMerges(clearRange(table, bounds, true, hiddenRows), bounds, [], 1, 1, hiddenRows))
  }

  function paste(event: ClipboardEvent<HTMLDivElement>) {
    if (!gridClipboard(event) || (!selection && (event.target as Element).closest('.sheet-toolbar'))) return
    const grid = readTableClipboard(event.clipboardData)
    if (!grid) return
    event.preventDefault()
    const sourceWidth = grid.reduce((max, row) => Math.max(max, row.length), 0)
    const single = grid.length === 1 && sourceWidth === 1
    const intoMerged = single && selectedMerge
    const target = intoMerged ? rangeBounds({ anchor, end: anchor }) : bounds
    const pasted = pasteRange(table, target, grid.length ? grid : [['']], sheet ? clipboardFormats(event.clipboardData, grid) : undefined, hiddenRows)
    if (!pasted) return
    const merges = sheet ? readCopiedMerges(event.clipboardData, grid.length, sourceWidth) : []
    change(intoMerged ? pasted.table : pasteMerges(pasted.table, { ...bounds, bottom: pasted.end.row, right: pasted.end.column },
      merges, grid.length || 1, sourceWidth || 1, hiddenRows))
    select({ row: bounds.top, column: bounds.left }, pasted.end)
  }

  function insert(axis: 'row' | 'column', at: number, count = 1) {
    revealSelection.current = sheet
    change(spliceTableAxis(table, axis, at, 0, count))
    if (axis === 'row') {
      select({ row: at, column: anchor.column }, { row: at + count - 1, column: anchor.column })
    } else {
      select({ row: anchor.row, column: at }, { row: anchor.row, column: at + count - 1 })
    }
  }

  const firstRemovable = Math.max(sheet ? 0 : 1, bounds.top)
  let rowCount = Math.max(0, bounds.bottom - firstRemovable + 1)
  for (const row of hiddenRows) if (row >= firstRemovable && row <= bounds.bottom) rowCount--
  const columnCount = bounds.right - bounds.left + 1
  const allColumns = bounds.left === 0 && bounds.right === width - 1
  function remove(axis: 'row' | 'column') {
    if (axis === 'row' ? !rowCount || rowCount >= height : allColumns) return
    revealSelection.current = sheet
    if (axis === 'row') {
      let next = table
      for (let r = bounds.bottom; r >= firstRemovable;) {
        if (hiddenRows.has(r)) { r--; continue }
        const last = r--
        while (r >= firstRemovable && !hiddenRows.has(r)) r--
        next = spliceTableAxis(next, axis, r + 1, last - r, 0)
      }
      change(next)
      select(clampCell({ row: firstRemovable, column: anchor.column }, height - rowCount, width))
    } else {
      change(spliceTableAxis(table, axis, bounds.left, columnCount, 0))
      select(clampCell({ row: anchor.row, column: bounds.left }, height, width - columnCount))
    }
  }

  function renderRow(row: MarkdownTable['rows'][number], index: number) {
    const inRange = selection && index >= bounds.top && index <= bounds.bottom
    const active = selection && anchor.row === index
    return <TableRow pinnedRow={index < pinnedRows} pinnedColumns={pinnedColumns} merges={mergedRows.get(index)} hidden={displayedHidden.has(index)} key={index} cells={row} align={align} index={index} sheet={sheet}
      columnWidths={table.columnWidths}
      height={sheet ? table.rowHeights?.[index] ?? undefined : undefined} resizeTab={anchor.row === index}
      beginResize={beginResize} resetSize={resetSize}
      left={inRange ? bounds.left : -1} right={inRange ? bounds.right : -1}
      active={active ? anchor.column : -1} editing={!!active && editing}
      tabColumn={!selection && index === 0 ? 0 : -1} edit={active ? edit : undefined} />
  }

  function runCellAction(action: SheetMenuAction) {
    setMenuPoint(undefined)
    switch (action) {
      case 'row-above': return insert('row', bounds.top, rowCount)
      case 'row-below': return insert('row', bounds.bottom + 1, rowCount)
      case 'column-left': return insert('column', bounds.left, columnCount)
      case 'column-right': return insert('column', bounds.right + 1, columnCount)
      case 'append-row': return insert('row', height)
      case 'append-column': return insert('column', width)
      case 'delete-rows': return remove('row')
      case 'delete-columns': return remove('column')
    }
  }

  const rangeStart = columnName(bounds.left) + (bounds.top + 1)
  const rangeEnd = columnName(bounds.right) + (bounds.bottom + 1)
  return <div ref={root} className={sheet ? 'table-block sheet-grid' : 'table-block'} data-cell-menu-open={menuPoint ? true : undefined}
    data-format-painter={!!brush || undefined}
    onBlur={event => {
      if (editing && hiddenRows.has(anchor.row) && !event.currentTarget.contains(event.relatedTarget)) setEditing(false)
    }}
    onKeyDown={keys} onCopy={event => copy(event, false)} onCut={event => copy(event, true)} onPaste={paste}>
    {sheet && <div className="sheet-toolbar" role="group" aria-label={t('表格工具栏')}>
      <SheetEditTools undo={undo} redo={redo} enabled={!!selection} painting={!!brush} togglePainter={togglePainter}
        insert={runCellAction} rowCount={rowCount} columnCount={columnCount} />
      <CellFormatTools format={formatState?.format ?? {}} mixed={formatState?.mixed}
        disabled={!selection} onChange={applyFormat}
        onBorders={preset => {
          const next = setRangeBorders(table, bounds, preset, hiddenRows)
          if (next !== table) change(next)
        }}
        onDecimalStep={step => {
          const next = stepRangeDecimals(table, bounds, step, hiddenRows)
          if (next !== table) change(next)
        }} />
      <SheetStructureTools table={table} bounds={bounds} hasSelection={!!selection} change={change} />
      <SheetDataTools table={table} bounds={bounds} hidden={hiddenRows} columnName={columnName}
        change={next => { setEditing(false); change(next) }} />
      <button type="button" className="sheet-cell-actions-trigger" disabled={!selection}
        title={t('单元格操作')} aria-label={t('单元格操作')} aria-haspopup="menu" aria-expanded={!!menuPoint}
        onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          openCellMenu(anchor, rect.left, rect.bottom)
        }}><Ellipsis size={16} aria-hidden="true" /></button>
      {selection && <span className="sheet-selection" title={t('当前选区')}><span className="visually-hidden">{t('当前选区')} </span>
        {rangeStart === rangeEnd ? rangeStart : rangeStart + ':' + rangeEnd}
      </span>}
    </div>}
    <div className="table-block-scroll" data-workspace-scroll={sheet ? 'sheet' : undefined}>
      <table ref={gridRef} style={sheet ? gridStyle : undefined} role="grid" aria-multiselectable="true" aria-label={t('表格')}
        onContextMenu={event => {
          const at = positionOf(event.target)
          if (!sheet || !at) return
          event.preventDefault()
          event.stopPropagation()
          if (event.clientX || event.clientY) openCellMenu(at, event.clientX, event.clientY)
          else {
            const rect = (event.target as Element).closest('td')!.getBoundingClientRect()
            openCellMenu(at, rect.left + 12, rect.bottom)
          }
        }}
        onChange={event => {
          const field = event.target
          if (!(field instanceof HTMLSelectElement) || !field.hasAttribute('data-cell-options')) return
          const at = positionOf(field)
          if (!at) return
          const cell = rows[at.row][at.column]
          const next = rows.slice()
          next[at.row] = rows[at.row].slice()
          next[at.row][at.column] = plainCellWithFormat(field.value,cell.format,cell)
          change({...table, rows:next})
          select(at)
        }}
        onPointerDown={pointerDown} onPointerMove={pointerMove}
        onPointerUp={finishDrag} onPointerCancel={stopDrag} onLostPointerCapture={stopDrag}
        onClick={event => {
          const hit = pick(event.target)
          // Touch and keyboard activation use click, allowing native touch scrolling.
          if (!hit || (event.detail && !touchTap.current)) return
          if (brush && hit.mode === 'cell') {
            select(hit.at)
            paint(rangeBounds({ anchor: hit.at, end: hit.at }))
          } else if (hit.mode === 'cell' && event.target !== input()) flushSync(() => select(hit.at, hit.at, 'edit'))
          else if (hit.mode !== 'cell') selectAxis(hit.mode, hit.at, hit.at)
        }}
        onDoubleClick={event => {
          const at = positionOf(event.target)
          if (at && !editing) select(at, at, 'edit')
        }}
        onFocus={event => {
          if (event.target instanceof HTMLTableCellElement) {
            const at = positionOf(event.target)
            if (at) select(at)
          }
        }}>
        {sheet && <colgroup><col className="sheet-gutter" />{align.map((_, c) => {
          const size = table.columnWidths?.[c]
          return <col key={c} style={size == null ? undefined : { '--sheet-column-width': `${size}px` } as CSSProperties} />
        })}</colgroup>}
        <thead>{sheet ? <tr><th className="sheet-coordinate"><button type="button" tabIndex={-1} data-select-all="" aria-label={t('选择整个表格')}><Grid2X2 size={12} aria-hidden="true" /></button></th>
          {align.map((_, c) => <th key={c} scope="col" className="sheet-coordinate"
            data-pinned-column={c < pinnedColumns || undefined} style={c < pinnedColumns ? { insetInlineStart: `var(--sheet-left-${c})` } : undefined} data-selected={!!selection && c >= bounds.left && c <= bounds.right || undefined}>
            <button type="button" tabIndex={-1} data-select-column={c} aria-label={t('选择 {0} 列', columnName(c))}>{columnName(c)}</button>
            <SheetResizeHandle axis="column" index={c} label={columnName(c)} size={table.columnWidths?.[c] ?? undefined}
              tabIndex={anchor.column === c ? 0 : -1} onStart={beginResize} onReset={resetSize} />
          </th>)}</tr> : renderRow(rows[0], 0)}</thead>
        <tbody>{sheet ? rows.map(renderRow) : rows.slice(1).map((row, index) => renderRow(row, index + 1))}</tbody>
      </table>
    </div>
    {sheet && menuPoint && <SheetCellMenu point={menuPoint} rowCount={rowCount} columnCount={columnCount}
      canDeleteRows={rowCount > 0 && rowCount < height} canDeleteColumns={!allColumns}
      showAppendRow={bounds.bottom < height - 1 || rowCount > 1}
      showAppendColumn={bounds.right < width - 1 || columnCount > 1}
      onAction={runCellAction} onClose={closeCellMenu} />}
    {!sheet && <div className="table-block-actions">
      <button type="button" onClick={() => insert('row', height)}><Plus size={13} />{t('添加行')}</button>
      <button type="button" onClick={() => insert('column', width)}><Plus size={13} />{t('添加列')}</button>
      {selection && <>
        <button type="button" disabled={bounds.top === 0} onClick={() => insert('row', bounds.top)}>{t('在上方插入行')}</button>
        <button type="button" onClick={() => insert('column', bounds.left)}>{t('在左侧插入列')}</button>
        <button type="button" disabled={!rowCount || rowCount >= height} onClick={() => remove('row')}><Minus size={13} />{t('删除选中行')}</button>
        <button type="button" disabled={allColumns} onClick={() => remove('column')}><Minus size={13} />{t('删除选中列')}</button>
      </>}
    </div>}
  </div>
}
