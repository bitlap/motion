import { boardSides, type BoardBox, type BoardPoint, type BoardSide } from '../../data/board'
import type { AlignmentGuide } from './alignment'
import { boxPort } from './geometry'

export function BoardPorts({ box, scale, title, target }: { box: BoardBox; scale: number; title: string; target?: BoardSide }) {
  return <g className="board-ports" aria-hidden="true">
    {boardSides.map(side => {
      const { x, y } = boxPort(box, side)
      return <g key={side} data-board-port={target ? undefined : side} data-port-target={target === side ? '' : undefined}>
        {!target && <>
          <title>{title}</title>
          <circle className="board-handle-hit" cx={x} cy={y} r={9 / scale} />
        </>}
        <circle className="board-port" cx={x} cy={y} r={(target === side ? 5 : 3.5) / scale} vectorEffect="non-scaling-stroke" />
      </g>
    })}
  </g>
}

export function BoardEndpointHandles({ points, scale, title }: { points: [BoardPoint, BoardPoint]; scale: number; title: string }) {
  return <g className="board-ports" aria-hidden="true">
    {(['from', 'to'] as const).map((name, index) => {
      const { x, y } = points[index]
      return <g key={name} data-board-endpoint={name}>
        <title>{title}</title>
        <circle className="board-handle-hit" cx={x} cy={y} r={9 / scale} />
        <circle className="board-port" cx={x} cy={y} r={4 / scale} vectorEffect="non-scaling-stroke" />
      </g>
    })}
  </g>
}

export function BoardGuides({ guides }: { guides: AlignmentGuide[] }) {
  return <g className="board-guides" aria-hidden="true">
    {guides.map(({ axis, position, from, to }) => axis === 'x'
      ? <line key={axis} x1={position} x2={position} y1={from} y2={to} vectorEffect="non-scaling-stroke" data-board-guide={axis} />
      : <line key={axis} x1={from} x2={to} y1={position} y2={position} vectorEffect="non-scaling-stroke" data-board-guide={axis} />)}
  </g>
}
