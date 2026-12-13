import { isBoardBox, type BoardBounds, type BoardBox, type BoardShape } from '../../data/board'
import { alignBox, type AlignmentGuide } from './alignment'
import { artworkBounds, shapeBounds } from './geometry'
import { translateSelection } from './selection'

type MovePreview = { changes: BoardShape[]; guides: AlignmentGuide[] }

function sameGuides(previous: AlignmentGuide[], next: AlignmentGuide[]) {
  return previous.length === next.length && previous.every((guide, i) => {
    const other = next[i]
    return guide.axis === other.axis && guide.position === other.position && guide.from === other.from && guide.to === other.to
  })
}

export function createMovePreview(selection: BoardShape[]) {
  const moving = selection.filter(isBoardBox)
  const movingIds = new Set(moving.map(shape => shape.id))
  let source: Map<string, BoardBox> | undefined
  let geometry: { bounds: BoardBounds; others: BoardBounds[] } | undefined
  let last: { dx: number; dy: number; preview: MovePreview } | undefined

  return (dx: number, dy: number, boxes: Map<string, BoardBox>, tolerance?: number): MovePreview => {
    if (source !== boxes) {
      source = boxes
      geometry = undefined
      last = undefined
    }
    let guides: AlignmentGuide[] = []
    if (tolerance !== undefined && moving.length) {
      geometry ??= {
        bounds: artworkBounds(moving, 0, boxes),
        others: [...boxes.values()].filter(box => !movingIds.has(box.id)).map(box => shapeBounds(box, boxes)),
      }
      const { bounds, others } = geometry
      const aligned = alignBox({ ...bounds, x: bounds.x + dx, y: bounds.y + dy }, others, tolerance)
      dx = aligned.shape.x - bounds.x
      dy = aligned.shape.y - bounds.y
      guides = aligned.guides
    }
    if (last && last.dx === dx && last.dy === dy && sameGuides(last.preview.guides, guides)) return last.preview
    const preview = { changes: translateSelection(selection, dx, dy, boxes), guides }
    last = { dx, dy, preview }
    return preview
  }
}
