import { useCallback, useLayoutEffect, useMemo, useRef, type CSSProperties, type RefObject } from 'react'
import type { MarkdownTable } from '../editor/text/markdown-input'
import type { SheetResizeAxis, SheetResizeSession } from './SheetResizeHandle'
import { resizeSheetAxis } from './table-range'

const gutterWidth = 32
const minimumAutoWidth = 104

export function useSheetSizing(
  gridRef: RefObject<HTMLTableElement | null>, table: MarkdownTable, change: (next: MarkdownTable) => void,
) {
  const latest = useRef({ table, change })
  useLayoutEffect(() => { latest.current = { table, change } }, [table, change])
  const columns = table.align.length
  const widths = table.columnWidths
  const gridStyle = useMemo(() => {
    let automatic = columns
    let specified = gutterWidth
    for (const width of widths ?? []) {
      if (width != null) { specified += width; automatic-- }
    }
    return {
      '--sheet-default-column-width': `max(${minimumAutoWidth}px, calc((100cqw - ${gutterWidth}px) / ${columns}))`,
      '--sheet-columns-width': `calc(${specified}px + ${automatic} * var(--sheet-default-column-width))`,
    } as CSSProperties
  }, [columns, widths])

  const resetSize = useCallback((axis: SheetResizeAxis, index: number) => {
    const { table, change } = latest.current
    const next = resizeSheetAxis(table, axis, index, null)
    if (next !== table) change(next)
  }, [])

  const beginResize = useCallback((axis: SheetResizeAxis, index: number): SheetResizeSession => {
    const grid = gridRef.current!
    const column = axis === 'column'
    const header = column ? grid.tHead!.rows[0].cells[index + 1] : grid.tBodies[0].rows[index].cells[0]
    const element = column ? grid.querySelector('colgroup')!.children[index + 1] as HTMLTableColElement : header.parentElement!
    const rect = header.getBoundingClientRect()
    const size = column ? rect.width : rect.height
    const initialTable = latest.current.table
    const property = column ? '--sheet-preview-column-width' : '--sheet-preview-cell-height'
    grid.dataset.resizing = axis
    return {
      size,
      preview(pixels) {
        // A preview changes layout only. Persist once on release so a drag is one undo step.
        element.style.setProperty(property, `${column ? pixels : pixels - 1}px`)
        if (column) grid.style.setProperty('--sheet-preview-delta', `${pixels - size}px`)
      },
      finish(pixels) {
        element.style.removeProperty(property)
        grid.style.removeProperty('--sheet-preview-delta')
        delete grid.dataset.resizing
        if (pixels === null || latest.current.table !== initialTable) return
        const next = resizeSheetAxis(initialTable, axis, index, pixels)
        if (next !== initialTable) latest.current.change(next)
      },
    }
  }, [gridRef])
  return { gridStyle, beginResize, resetSize }
}
