import type { BoardPoint } from '../../data/board'

type View = BoardPoint & { scale: number }
type Pair = [BoardPoint, BoardPoint]
const center = ([a, b]: Pair) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const span = ([a, b]: Pair) => Math.hypot(a.x - b.x, a.y - b.y)

// 双指缩放以手势起始中心的世界坐标为锚点，同时支持双指平移。
export function pinchViewport(view: View, start: Pair, current: Pair, minimum: number, maximum: number): View {
  const before = center(start)
  const after = center(current)
  const scale = Math.min(maximum, Math.max(minimum, view.scale * span(current) / Math.max(1, span(start))))
  return { x: after.x - (before.x - view.x) * scale / view.scale,
    y: after.y - (before.y - view.y) * scale / view.scale, scale }
}
