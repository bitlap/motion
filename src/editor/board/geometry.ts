import { boardSides, isBoardBox, type BoardArrow, type BoardBounds, type BoardBox, type BoardEndpoint, type BoardPoint, type BoardShape, type BoardSide } from '../../data/board'

export const distance = (a: BoardPoint, b: BoardPoint) => Math.hypot(a.x - b.x, a.y - b.y)
export const translatePoint = (point: BoardPoint, dx: number, dy: number): BoardPoint => ({ x: point.x + dx, y: point.y + dy })
export const center = (box: BoardBounds): BoardPoint => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
export const normalizeRotation = (degrees: number) => ((degrees % 360) + 540) % 360 - 180
export const corners = (a: BoardPoint, b: BoardPoint): BoardBounds => ({
  x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y),
})

export function boxesById(shapes: BoardShape[]) {
  return new Map(shapes.filter(isBoardBox).map(shape => [shape.id, shape]))
}

export function rotatePoint(point: BoardPoint, around: BoardPoint, degrees: number) {
  if (!degrees) return point
  const angle = degrees * Math.PI / 180
  const x = point.x - around.x, y = point.y - around.y
  return translatePoint(around, x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle))
}

export function boxPort(box: BoardBox, side: BoardSide): BoardEndpoint {
  const middle = center(box)
  const offset = { top: [0, -box.height / 2], right: [box.width / 2, 0], bottom: [0, box.height / 2], left: [-box.width / 2, 0] }[side]
  return { ...rotatePoint(translatePoint(middle, offset[0], offset[1]), middle, box.rotation ?? 0), box: box.id, side }
}

export function connectionTarget(point: BoardPoint, opposite: BoardPoint, boxes: Map<string, BoardBox>,
  hit: BoardBox | undefined, sourceId: string | undefined, tolerance: number): BoardEndpoint {
  if (hit && hit.id !== sourceId) {
    const middle = center(hit)
    const local = rotatePoint(point, middle, -(hit.rotation ?? 0))
    const nearCenter = Math.abs(middle.x - local.x) < hit.width / 4 && Math.abs(middle.y - local.y) < hit.height / 4
    if (nearCenter) {
      const facing = rotatePoint(opposite, middle, -(hit.rotation ?? 0))
      const dx = (facing.x - middle.x) / hit.width
      const dy = (facing.y - middle.y) / hit.height
      const side = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'bottom' : 'top')
      return boxPort(hit, side)
    }
    return boardSides.map(side => boxPort(hit, side)).reduce((closest, port) =>
      distance(point, port) < distance(point, closest) ? port : closest)
  }
  let nearest: BoardEndpoint = point
  let gap = tolerance
  for (const box of boxes.values()) {
    if (box.id === sourceId) continue
    for (const side of boardSides) {
      const port = boxPort(box, side)
      const separation = distance(point, port)
      if (separation >= gap) continue
      nearest = port
      gap = separation
    }
  }
  return nearest
}

function anchor(end: BoardEndpoint, toward: BoardPoint, boxes: Map<string, BoardBox>): BoardPoint {
  const box = end.box ? boxes.get(end.box) : undefined
  if (!box) return end
  if (end.side) return boxPort(box, end.side)
  const middle = center(box)
  const local = rotatePoint(toward, middle, -(box.rotation ?? 0))
  const x = local.x - middle.x
  const y = local.y - middle.y
  const horizontal = Math.abs(x) / (box.width / 2)
  const vertical = Math.abs(y) / (box.height / 2)
  const factor = box.kind === 'ellipse' ? Math.hypot(horizontal, vertical)
    : box.kind === 'diamond' ? horizontal + vertical : Math.max(horizontal, vertical)
  return factor ? rotatePoint(translatePoint(middle, x / factor, y / factor), middle, box.rotation ?? 0) : middle
}

export function arrowPoints(arrow: BoardArrow, boxes: Map<string, BoardBox>): [BoardPoint, BoardPoint] {
  const start = arrow.from.box ? boxes.get(arrow.from.box) : undefined
  const end = arrow.to.box ? boxes.get(arrow.to.box) : undefined
  const targetOf = (endpoint: BoardEndpoint, box?: BoardBox) => !box ? endpoint : endpoint.side ? boxPort(box, endpoint.side) : center(box)
  return [anchor(arrow.from, targetOf(arrow.to, end), boxes), anchor(arrow.to, targetOf(arrow.from, start), boxes)]
}

export function arrowPath(arrow: BoardArrow, boxes: Map<string, BoardBox>) {
  const [from, to] = arrowPoints(arrow, boxes)
  if (!arrow.route) return [from, to]
  const horizontal = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)
  function exit(point: BoardPoint, end: BoardEndpoint, fallback: BoardPoint) {
    if (!end.side || !end.box) return { point, horizontal }
    const box = boxes.get(end.box)
    if (!box) return { point, horizontal }
    const middle = center(box)
    const dirX = point.x - middle.x, dirY = point.y - middle.y
    const alongX = Math.abs(dirX) >= Math.abs(dirY)
    const offset = alongX ? Math.sign(dirX || point.x - fallback.x) : Math.sign(dirY || point.y - fallback.y)
    return { point: translatePoint(point, alongX ? offset * 20 : 0, alongX ? 0 : offset * 20), horizontal: alongX }
  }
  const a = exit(from, arrow.from, to)
  const b = exit(to, arrow.to, from)
  const x = (a.point.x + b.point.x) / 2, y = (a.point.y + b.point.y) / 2
  const bends = a.horizontal && b.horizontal ? [{ x, y: a.point.y }, { x, y: b.point.y }]
    : !a.horizontal && !b.horizontal ? [{ x: a.point.x, y }, { x: b.point.x, y }]
    : [a.horizontal ? { x: b.point.x, y: a.point.y } : { x: a.point.x, y: b.point.y }]
  const segments = [from, a.point, ...bends, b.point, to].filter((point, index, points) => !index || distance(point, points[index - 1]) > .01)
  return segments.length < 2 ? [from, to] : segments
}

export function pathMiddle(points: BoardPoint[]) {
  const lengths = points.slice(1).map((point, index) => distance(points[index], point))
  let remaining = lengths.reduce((total, length) => total + length, 0) / 2
  for (const [index, length] of lengths.entries()) {
    if (length && remaining <= length) {
      const start = points[index], end = points[index + 1]
      return translatePoint(start, (end.x - start.x) * remaining / length, (end.y - start.y) * remaining / length)
    }
    remaining -= length
  }
  return points[0]
}

export function shapeBounds(shape: BoardShape, boxes: Map<string, BoardBox>): BoardBounds {
  if (isBoardBox(shape)) {
    if (!shape.rotation) return shape
    const { x, y, width, height, rotation } = shape
    const middle = center(shape)
    return boundsOfPoints([shape, { x: x + width, y }, { x, y: y + height }, { x: x + width, y: y + height }]
      .map(point => rotatePoint(point, middle, rotation)))
  }
  if (shape.kind === 'arrow') {
    const points = arrowPath(shape, boxes)
    if (!shape.label) return boundsOfPoints(points)
    const middle = pathMiddle(points)
    return boundsOfPoints([...points, translatePoint(middle, -94, -34), translatePoint(middle, 94, 22)])
  }
  return boundsOfPoints(shape.points)
}

function boundsOfPoints(points: BoardPoint[]): BoardBounds {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const { x, y } of points) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export function artworkBounds(shapes: BoardShape[], padding = 36, boxes = boxesById(shapes)): BoardBounds {
  if (!shapes.length) return { x: -360, y: -120, width: 720, height: 240 }
  const bounds = boundsOfPoints(shapes.flatMap(shape => {
    const { x, y, width, height } = shapeBounds(shape, boxes)
    return [{ x, y }, { x: x + width, y: y + height }]
  }))
  return { x: bounds.x - padding, y: bounds.y - padding, width: bounds.width + padding * 2, height: bounds.height + padding * 2 }
}

export function moveShape(shape: BoardShape, dx: number, dy: number, boxes: Map<string, BoardBox>): BoardShape {
  if (shape.kind === 'pen') return { ...shape, points: shape.points.map(point => translatePoint(point, dx, dy)) }
  if (shape.kind === 'arrow') {
    const [from, to] = arrowPoints(shape, boxes)
    return { ...shape, from: translatePoint(from, dx, dy), to: translatePoint(to, dx, dy) }
  }
  return { ...shape, ...translatePoint(shape, dx, dy) }
}
