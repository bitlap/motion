import type { SheetAxis } from './sheet-dimensions'

export type SheetRect = { top: number; bottom: number; left: number; right: number }
export type SheetStructure = { merges?: SheetRect[]; frozenRows?: number; frozenColumns?: number }

export function intersects(a: SheetRect, b: SheetRect) {
  return a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right
}

export function indexMerges(merges?: readonly SheetRect[]) {
  const byRow = new Map<number, SheetRect[]>()
  for (const rect of merges ?? []) {
    for (let r = rect.top; r <= rect.bottom; r++) {
      const line = byRow.get(r)
      if (line) line.push(rect)
      else byRow.set(r, [rect])
    }
  }
  for (const line of byRow.values()) line.sort((a, b) => a.left - b.left)
  return byRow
}

export function mergeAt(line: readonly SheetRect[] | undefined, column: number) {
  if (!line) return
  let low = 0, high = line.length - 1
  while (low <= high) {
    const mid = Math.floor((low + high) / 2), range = line[mid]
    if (column < range.left) high = mid - 1
    else if (column > range.right) low = mid + 1
    else return range
  }
}

export function validStructure(shape: SheetStructure, height: number, width: number) {
  const count = (n: number | undefined, max: number) => n === undefined || Number.isInteger(n) && n >= 0 && n <= max
  if (!count(shape.frozenRows, height) || !count(shape.frozenColumns, width)) return false
  if (shape.merges === undefined) return true
  if (!Array.isArray(shape.merges) || shape.merges.length > height * width / 2) return false
  let area = 0
  for (const rect of shape.merges) {
    if (!rect || ![rect.top, rect.bottom, rect.left, rect.right].every(Number.isInteger) ||
      rect.top < 0 || rect.left < 0 || rect.bottom >= height || rect.right >= width || rect.top > rect.bottom || rect.left > rect.right ||
      rect.top === rect.bottom && rect.left === rect.right) return false
    area += (rect.bottom - rect.top + 1) * (rect.right - rect.left + 1)
    if (area > height * width) return false
  }
  for (const line of indexMerges(shape.merges).values()) {
    if (line.some((rect, i) => i > 0 && line[i - 1].right >= rect.left)) return false
  }
  return true
}

export function expandMergedSelection(bounds: SheetRect, merges?: readonly SheetRect[]) {
  if (!merges?.length) return bounds
  let result = bounds
  let previous: SheetRect
  do {
    previous = result
    for (const rect of merges) {
      if (intersects(rect, result) && (rect.top < result.top || rect.bottom > result.bottom || rect.left < result.left || rect.right > result.right)) {
        result = { top: Math.min(rect.top, result.top), bottom: Math.max(rect.bottom, result.bottom),
          left: Math.min(rect.left, result.left), right: Math.max(rect.right, result.right) }
      }
    }
  } while (result !== previous)
  return result
}

export function containsFreezeBoundary(bounds: SheetRect, structure: SheetStructure) {
  const row = structure.frozenRows ?? 0, col = structure.frozenColumns ?? 0
  return bounds.top < row && row <= bounds.bottom || bounds.left < col && col <= bounds.right
}

export function mergeRange<T extends SheetStructure>(table: T, bounds: SheetRect, split: boolean): T {
  const range = expandMergedSelection(bounds, table.merges)
  if (!split && (range.left === range.right && range.top === range.bottom || containsFreezeBoundary(range, table))) return table
  const kept = (table.merges ?? []).filter(rect => !intersects(rect, range))
  if (split && kept.length === (table.merges?.length ?? 0)) return table
  if (!split) kept.push(range)
  return { ...table, merges: kept.length ? kept : undefined }
}

export function spliceSheetStructure<T extends SheetStructure>(table: T, axis: SheetAxis, at: number, removed: number, added: number): T {
  const first = axis === 'row' ? 'top' : 'left', last = axis === 'row' ? 'bottom' : 'right'
  const freeze = axis === 'row' ? 'frozenRows' : 'frozenColumns'
  const frozen = table[freeze] ?? 0
  if (!table.merges?.length && !frozen) return table
  const merges: SheetRect[] = []
  for (const rect of table.merges ?? []) {
    const start = rect[first], end = rect[last] + 1
    const before = Math.max(0, Math.min(end, at) - start)
    const after = Math.max(0, end - Math.max(start, at + removed))
    if (!before && !after) continue
    const pos = before ? start : Math.max(start, at + removed) + added - removed
    const size = before + after + (before && after ? added : 0)
    const next = { ...rect, [first]: pos, [last]: pos + size - 1 }
    if (next.top !== next.bottom || next.left !== next.right) merges.push(next)
  }
  const nextFrozen = frozen - Math.max(0, Math.min(removed, frozen - at)) + (at < frozen ? added : 0)
  return { ...table, merges: merges.length ? merges : undefined, [freeze]: nextFrozen || undefined }
}
