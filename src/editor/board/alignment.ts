import type { BoardBounds, BoardBox } from '../../data/board'

type Axis = 'x' | 'y'
type Match = { other: BoardBox; offset: number; position: number; priority: number }
export type AlignmentGuide = { axis: Axis; position: number; from: number; to: number }

function stops(box: BoardBounds, axis: Axis) {
  const start = box[axis]
  const size = axis === 'x' ? box.width : box.height
  return [start, start + size / 2, start + size]
}

function nearestMatch(box: BoardBounds, others: BoardBox[], axis: Axis, tolerance: number, minimumSize?: number): Match | undefined {
  const values = stops(box, axis)
  const firstStop = minimumSize === undefined ? 0 : 2
  const size = axis === 'x' ? box.width : box.height
  let best: Match | undefined
  for (const other of others) {
    const candidates = stops(other, axis)
    for (let from = firstStop; from < values.length; from++) {
      for (const [to, position] of candidates.entries()) {
        const offset = position - values[from]
        const gap = Math.abs(offset)
        if (gap > tolerance || (minimumSize !== undefined && size + offset < minimumSize)) continue
        const priority = from === to ? 0 : 1
        if (!best || gap < Math.abs(best.offset) || (gap === Math.abs(best.offset) && priority < best.priority)) {
          best = { other, offset, position, priority }
        }
      }
    }
  }
  return best
}

export function alignBox<T extends BoardBounds>(box: T, others: BoardBox[], tolerance: number, minimumSize?: number) {
  const x = nearestMatch(box, others, 'x', tolerance, minimumSize)
  const y = nearestMatch(box, others, 'y', tolerance, minimumSize)
  const guides: AlignmentGuide[] = []
  if (!x && !y) return { shape: box, guides }

  const dx = x?.offset ?? 0
  const dy = y?.offset ?? 0
  const shape = minimumSize === undefined
    ? { ...box, x: box.x + dx, y: box.y + dy }
    : { ...box, width: box.width + dx, height: box.height + dy }

  if (x) guides.push({
    axis: 'x', position: x.position,
    from: Math.min(shape.y, x.other.y) - tolerance,
    to: Math.max(shape.y + shape.height, x.other.y + x.other.height) + tolerance,
  })
  if (y) guides.push({
    axis: 'y', position: y.position,
    from: Math.min(shape.x, y.other.x) - tolerance,
    to: Math.max(shape.x + shape.width, y.other.x + y.other.width) + tolerance,
  })
  return { shape, guides }
}
