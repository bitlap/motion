export type BoardPoint = { x: number; y: number }
export type BoardBounds = BoardPoint & { width: number; height: number }
export const boardColors = ['neutral', 'blue', 'green', 'yellow', 'red', 'purple'] as const
export type BoardColor = typeof boardColors[number]
export const boardBoxes = ['rectangle', 'ellipse', 'diamond', 'note', 'text', 'image'] as const
export type BoardBoxKind = typeof boardBoxes[number]
type BoardItem = { id: string; color: BoardColor; group?: string; locked?: boolean }
export type BoardBox = BoardItem & BoardBounds & { kind: BoardBoxKind; label: string; rotation?: number; asset?: string; outline?: boolean }
export type BoardStroke = BoardItem & { kind: 'pen'; points: BoardPoint[] }
export const boardSides = ['top', 'right', 'bottom', 'left'] as const
export type BoardSide = typeof boardSides[number]
export const isBoardSide = (value: unknown): value is BoardSide => boardSides.some(side => side === value)
export type BoardEndpoint = BoardPoint & { box?: string; side?: BoardSide }
export type BoardArrow = BoardItem & { kind: 'arrow'; from: BoardEndpoint; to: BoardEndpoint; label?: string; route?: 'elbow'; heads?: 'none' | 'both'; dashed?: boolean }
export type BoardShape = BoardBox | BoardStroke | BoardArrow
export type Board = { version: 1; shapes: BoardShape[] }

export const emptyBoard: Board = { version: 1, shapes: [] }
export const boardFence = 'motion-board'

export function isBoardBox(shape: BoardShape): shape is BoardBox {
  return shape.kind !== 'pen' && shape.kind !== 'arrow'
}

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const point = (value: unknown): value is Record<string, unknown> & BoardPoint => record(value) && finite(value.x) && finite(value.y)
const endpoint = (value: unknown) => point(value) && (value.box === undefined || typeof value.box === 'string') &&
  (value.side === undefined || typeof value.box === 'string' && isBoardSide(value.side))

export function isBoard(value: unknown): value is Board {
  if (!record(value) || value.version !== 1 || !Array.isArray(value.shapes)) return false
  const ids = new Set<string>()
  return value.shapes.every((shape: unknown) => {
    if (!record(shape) || typeof shape.id !== 'string' || ids.has(shape.id) || !boardColors.some(color => color === shape.color)) return false
    ids.add(shape.id)
    if (shape.group !== undefined && typeof shape.group !== 'string' || shape.locked !== undefined && typeof shape.locked !== 'boolean') return false
    if (shape.kind === 'arrow') return endpoint(shape.from) && endpoint(shape.to) &&
      (shape.label === undefined || typeof shape.label === 'string') && (shape.route === undefined || shape.route === 'elbow') &&
      (shape.heads === undefined || shape.heads === 'none' || shape.heads === 'both') && (shape.dashed === undefined || typeof shape.dashed === 'boolean')
    if (shape.kind === 'pen') return Array.isArray(shape.points) && shape.points.length > 0 && shape.points.every(point)
    return boardBoxes.some(kind => kind === shape.kind) && point(shape) && typeof shape.label === 'string' &&
      finite(shape.width) && finite(shape.height) && shape.width > 0 && shape.height > 0 &&
      (shape.rotation === undefined || finite(shape.rotation)) && (shape.outline === undefined || typeof shape.outline === 'boolean') &&
      (shape.kind !== 'image' || typeof shape.asset === 'string' && /^[a-f\d]{64}$/.test(shape.asset))
  })
}

export function parseBoard(source: string): Board | undefined {
  try {
    const value: unknown = JSON.parse(source)
    return isBoard(value) ? value : undefined
  } catch { return undefined }
}

export function boardText(board: Board | undefined) {
  return board?.shapes.flatMap(shape => shape.kind !== 'pen' && shape.label ? [shape.label] : []).join(' ') ?? ''
}

export function boardAssetIds(shapes: BoardShape[] | undefined) {
  return new Set(shapes?.flatMap(shape => shape.kind === 'image' && shape.asset ? [shape.asset] : []))
}
