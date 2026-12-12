import { isBoardBox, type BoardBounds, type BoardBox, type BoardEndpoint, type BoardPoint, type BoardShape } from '../../data/board'
import { key } from '../../data/model'
import { arrowPoints, artworkBounds, boxesById, moveShape, shapeBounds, translatePoint } from './geometry'

export function selectionWithGroups(shapes: BoardShape[], ids: Iterable<string>) {
  const selected = new Set(ids)
  const groups = new Set(shapes.flatMap(shape => shape.group && selected.has(shape.id) ? [shape.group] : []))
  return shapes.filter(shape => selected.has(shape.id) || shape.group && groups.has(shape.group)).map(shape => shape.id)
}

export function marqueeSelection(shapes: BoardShape[], bounds: BoardBounds, start: string[]) {
  const boxes = boxesById(shapes)
  const ids = shapes.filter(shape => {
    const area = shapeBounds(shape, boxes)
    return area.x >= bounds.x && area.y >= bounds.y &&
      area.x + area.width <= bounds.x + bounds.width && area.y + area.height <= bounds.y + bounds.height
  }).map(shape => shape.id)
  return selectionWithGroups(shapes, [...start, ...ids])
}

export function includedShapes(shapes: BoardShape[], ids: Set<string>) {
  return shapes.filter(shape => ids.has(shape.id) || shape.kind === 'arrow' && shape.from.box && shape.to.box &&
    ids.has(shape.from.box) && ids.has(shape.to.box))
}

export function omitShapes(shapes: BoardShape[], ids: Set<string>) {
  return shapes.filter(shape => !ids.has(shape.id) && !(shape.kind === 'arrow' &&
    (shape.from.box && ids.has(shape.from.box) || shape.to.box && ids.has(shape.to.box))))
}

export function duplicateShapes(source: BoardShape[], origin: BoardPoint, all: BoardShape[] = source) {
  const boxes = boxesById(all)
  const bounds = artworkBounds(source, 0, boxes)
  const dx = origin.x - bounds.x, dy = origin.y - bounds.y
  const ids = new Map(source.map(shape => [shape.id, key()]))
  const groups = new Map(source.flatMap(shape => shape.group ? [[shape.group, key()] as const] : []))
  return source.map(shape => {
    const identity = { id: ids.get(shape.id)!, group: shape.group ? groups.get(shape.group) : undefined, locked: undefined }
    if (shape.kind !== 'arrow') return { ...moveShape(shape, dx, dy, boxes), ...identity }
    const [from, to] = arrowPoints(shape, boxes)
    function newEnd(endpoint: BoardEndpoint, point: BoardPoint): BoardEndpoint {
      const box = endpoint.box ? ids.get(endpoint.box) : undefined
      return { ...translatePoint(point, dx, dy), box, side: box ? endpoint.side : undefined }
    }
    return { ...shape, ...identity, from: newEnd(shape.from, from), to: newEnd(shape.to, to) }
  })
}

export function translateSelection(shapes: BoardShape[], dx: number, dy: number, boxes: Map<string, BoardBox>) {
  return shapes.filter(shape => !shape.locked).map(shape => {
    if (shape.kind !== 'arrow') return moveShape(shape, dx, dy, boxes)
    const translateEnd = (end: BoardEndpoint) => end.box && boxes.has(end.box) ? end : translatePoint(end, dx, dy)
    return { ...shape, from: translateEnd(shape.from), to: translateEnd(shape.to) }
  })
}

export type LayerAction = 'front' | 'back' | 'forward' | 'backward'

export function reorderShapes(shapes: BoardShape[], ids: Set<string>, action: LayerAction) {
  if (action === 'front' || action === 'back') {
    const selected = shapes.filter(shape => ids.has(shape.id))
    const rest = shapes.filter(shape => !ids.has(shape.id))
    return action === 'front' ? [...rest, ...selected] : [...selected, ...rest]
  }
  const next = [...shapes]
  if (action === 'backward') next.reverse()
  for (let index = next.length - 2; index >= 0; index--) {
    if (ids.has(next[index].id) && !ids.has(next[index + 1].id)) {
      [next[index], next[index + 1]] = [next[index + 1], next[index]]
    }
  }
  return action === 'backward' ? next.reverse() : next
}

export type LayoutAction = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' |
  'horizontal' | 'vertical' | 'width' | 'height' | 'size' | 'tidy'

type VisualBox = { shape: BoardBox; bounds: BoardBounds }

function place({ shape, bounds }: VisualBox, x = bounds.x, y = bounds.y): BoardBox {
  return { ...shape, x: shape.x + x - bounds.x, y: shape.y + y - bounds.y }
}

function arrangeGrid(items: VisualBox[], bounds: BoardBounds) {
  const columns = Math.ceil(Math.sqrt(items.length))
  const width = Math.max(...items.map(item => item.bounds.width))
  const height = Math.max(...items.map(item => item.bounds.height))
  const ordered = [...items].sort((a, b) => a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x)
  return ordered.map((item, index) => place(item,
    bounds.x + (index % columns) * (width + 32),
    bounds.y + Math.floor(index / columns) * (height + 32),
  ))
}

function distribute(items: VisualBox[], bounds: BoardBounds, alongX: boolean) {
  const axis = alongX ? 'x' : 'y'
  const dimension = alongX ? 'width' : 'height'
  const ordered = [...items].sort((a, b) => a.bounds[axis] - b.bounds[axis])
  const used = items.reduce((sum, item) => sum + item.bounds[dimension], 0)
  const gap = Math.max(0, (bounds[dimension] - used) / (items.length - 1))
  let position = bounds[axis]
  return ordered.map(item => {
    const next = alongX ? place(item, position) : place(item, undefined, position)
    position += item.bounds[dimension] + gap
    return next
  })
}

export function layoutShapes(selection: BoardShape[], action: LayoutAction) {
  const shapes = selection.filter(isBoardBox).filter(shape => !shape.locked)
  if (shapes.length < 2) return []
  const boxes = boxesById(shapes)
  const items = shapes.map(shape => ({ shape, bounds: shapeBounds(shape, boxes) }))
  const bounds = artworkBounds(shapes, 0, boxes)
  const maxWidth = Math.max(...shapes.map(shape => shape.width))
  const maxHeight = Math.max(...shapes.map(shape => shape.height))
  if (action === 'tidy') return arrangeGrid(items, bounds)
  if (action === 'horizontal' || action === 'vertical') return distribute(items, bounds, action === 'horizontal')
  return items.map(item => {
    const { shape, bounds: visual } = item
    switch (action) {
      case 'left': return place(item, bounds.x)
      case 'center': return place(item, bounds.x + (bounds.width - visual.width) / 2)
      case 'right': return place(item, bounds.x + bounds.width - visual.width)
      case 'top': return place(item, undefined, bounds.y)
      case 'middle': return place(item, undefined, bounds.y + (bounds.height - visual.height) / 2)
      case 'bottom': return place(item, undefined, bounds.y + bounds.height - visual.height)
      case 'width': return { ...shape, width: maxWidth }
      case 'height': return { ...shape, height: maxHeight }
      case 'size': return { ...shape, width: maxWidth, height: maxHeight }
    }
  })
}
