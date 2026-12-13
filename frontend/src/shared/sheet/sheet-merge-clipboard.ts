import { containsFreezeBoundary, intersects, validStructure, type SheetRect } from './sheet-structure'
import type { MarkdownTable } from '../editor/text/markdown-input'

export function copiedMerges(table: MarkdownTable, bounds: SheetRect, hidden: ReadonlySet<number>) {
  const gridRow = (r: number) => {
    let relative = r - bounds.top
    for (const h of hidden) if (bounds.top <= h && h < r) relative--
    return relative
  }
  return table.merges?.filter(rect => intersects(rect, bounds) && !hidden.has(rect.top)).map(rect => ({
    top: gridRow(rect.top), bottom: gridRow(rect.bottom), left: rect.left - bounds.left, right: rect.right - bounds.left,
  }))
}

export function readCopiedMerges(data: DataTransfer, height: number, width: number): SheetRect[] {
  const html = data.getData('text/html')
  if (!html.includes('data-motion-merges')) return []
  const template = document.createElement('template')
  template.innerHTML = html
  const source = template.content.querySelector<HTMLTableElement>('table[data-motion-grid]')?.dataset.motionMerges
  if (source) try {
    const merges = JSON.parse(source)
    if (Array.isArray(merges) && validStructure({ merges }, height, width)) return merges
  } catch { /* Treat unsupported clipboard metadata as ordinary cells. */ }
  return []
}

export function pasteMerges(table: MarkdownTable, bounds: SheetRect, source: SheetRect[], height: number, width: number, hidden: ReadonlySet<number>) {
  if (!source.length && !table.merges?.length) return table
  const merges = (table.merges ?? []).filter(rect => !intersects(bounds, rect) || hidden.has(rect.top))
  if (source.length) {
    const visible = []
    for (let r = bounds.top; r <= bounds.bottom; r++) if (!hidden.has(r)) visible.push(r)
    for (let y = 0; y < visible.length; y += height) {
      for (let x = bounds.left; x <= bounds.right; x += width) {
        for (const rect of source) {
          const top = visible[y + rect.top], bottom = visible[y + rect.bottom]
          const placed = { top, bottom, left: x + rect.left, right: x + rect.right }
          if (bottom === undefined || bottom - top !== rect.bottom - rect.top || placed.right > bounds.right ||
            table.filters?.length && top !== bottom || containsFreezeBoundary(placed, table)) continue
          merges.push(placed)
        }
      }
    }
  }
  return { ...table, merges: merges.length ? merges : undefined }
}
