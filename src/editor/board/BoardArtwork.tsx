import { isValidElement, memo, useMemo, type ReactNode } from 'react'
import { boardFence, isBoardBox, parseBoard, type BoardArrow, type BoardBox, type BoardBoxKind, type BoardPoint, type BoardShape } from '../../data/board'
import { arrowPath, artworkBounds, boxesById, center, pathMiddle } from './geometry'
import { useBoardImages, type BoardAssets } from './board-images'
import { boardLabelArea, boardLabelLines } from './label-layout'
import './board.css'

function BoardLabel({ label, kind, width, height, position }: {
  label: string; kind: BoardBoxKind | 'arrow'; width: number; height: number; position: BoardPoint
}) {
  const area = useMemo(() => boardLabelArea(kind, width, height), [kind, width, height])
  const lines = useMemo(() => boardLabelLines(label, area), [label, area])
  const className = kind === 'arrow' ? 'board-label board-connector-label' : 'board-label'
  return <text className={className} textAnchor="middle" dominantBaseline="alphabetic" xmlSpace="preserve"
    fontFamily={area.text.fontFamily} fontWeight={area.text.fontWeight} fontSize={area.text.fontSize}>
    {lines.map((line, index) => <tspan key={index} x={position.x + line.x} y={position.y + line.y}>{line.text}</tspan>)}
  </text>
}

function BoxArtwork({ shape, hideLabel, image }: { shape: BoardBox; hideLabel: boolean; image?: string }) {
  const { x, y, width, height, kind, label } = shape
  const middle = x + width / 2
  const half = y + height / 2
  if (kind === 'image') return <>
    <rect className={image ? 'board-image-hit' : 'board-box board-image-placeholder'} {...{ x, y, width, height }} />
    <image {...{ x, y, width, height }} href={image} preserveAspectRatio="xMidYMid meet" />
  </>
  const noteFold = Math.min(15, width / 5, height / 5)
  return <>
    {kind === 'ellipse' && <ellipse className="board-box" cx={middle} cy={half} rx={width / 2} ry={height / 2} />}
    {kind === 'diamond' && <polygon className="board-box" points={`${middle},${y} ${x + width},${half} ${middle},${y + height} ${x},${half}`} />}
    {kind === 'rectangle' && <rect className="board-box" {...{ x, y, width, height }} rx={Math.min(9, height / 4, width / 4)} />}
    {kind === 'note' && <>
      <path className="board-box board-note" d={`M ${x} ${y} h ${width} v ${height - noteFold} l ${-noteFold} ${noteFold} H ${x} Z`} />
      <path className="board-note-fold" d={`M ${x + width - noteFold} ${y + height} v ${-noteFold} h ${noteFold} Z`} />
    </>}
    {kind === 'text' && <rect {...{ x, y, width, height }} fill="transparent" />}
    {!hideLabel && label && <BoardLabel label={label} kind={kind} width={width} height={height} position={{ x: middle, y: half }} />}
  </>
}

function ArrowArtwork({ shape, boxes, interactive, hideLabel }: { shape: BoardArrow; boxes: Map<string, BoardBox>; interactive?: boolean; hideLabel: boolean }) {
  const points = arrowPath(shape, boxes)
  const from = points[0], to = points.at(-1)!
  const coords = points.map(({ x, y }) => `${x},${y}`).join(' ')
  const lineClass = 'board-line board-connector-line' + (shape.dashed ? ' board-dashed' : '')
  const middle = pathMiddle(points)
  function head(from: BoardPoint, to: BoardPoint) {
    const angle = Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI
    return <path className="board-line" d="M -11 -5 L 0 0 L -11 5" transform={`translate(${to.x} ${to.y}) rotate(${angle})`} />
  }
  return <>
    {interactive && <polyline className="board-hit-line" points={coords} />}
    {shape.route ? <polyline className={lineClass} points={coords} />
      : <line className={lineClass} x1={from.x} y1={from.y} x2={to.x} y2={to.y} />}
    {shape.heads !== 'none' && head(points[points.length - 2], to)}
    {shape.heads === 'both' && head(points[1], from)}
    {!hideLabel && shape.label && <BoardLabel label={shape.label} kind="arrow" width={180} height={58} position={middle} />}
  </>
}

type ArtworkProps = {
  shapes: BoardShape[]
  editingLabel?: string
  connectTarget?: string
  interactive?: boolean
  images?: Map<string, string>
}

export const BoardArtwork = memo(function BoardArtwork({ shapes, editingLabel, connectTarget, interactive, images }: ArtworkProps) {
  const boxes = boxesById(shapes)
  return shapes.map(shape => <g key={shape.id} data-shape-id={interactive ? shape.id : undefined} data-board-connect-target={connectTarget === shape.id ? '' : undefined}
    data-board-color={shape.color} data-board-kind={shape.kind} data-board-outline={isBoardBox(shape) && shape.outline || undefined}
    transform={isBoardBox(shape) && shape.rotation ? `rotate(${shape.rotation} ${center(shape).x} ${center(shape).y})` : undefined}>
    {isBoardBox(shape) ? <BoxArtwork shape={shape} hideLabel={editingLabel === shape.id} image={shape.asset ? images?.get(shape.asset) : undefined} />
      : shape.kind === 'arrow' ? <ArrowArtwork shape={shape} boxes={boxes} interactive={interactive} hideLabel={editingLabel === shape.id} /> : (() => {
        const points = shape.points.map(({ x, y }) => `${x},${y}`).join(' ')
        const first = shape.points[0]
        return shape.points.length === 1
          ? <circle className="board-ink-dot" cx={first.x} cy={first.y} r={2} />
          : <>
            {interactive && <polyline className="board-hit-line" points={points} />}
            <polyline className="board-line board-ink" points={points} />
          </>
      })()}
  </g>)
})

export function BoardPreview({ shapes, print = false, images }: { shapes: BoardShape[]; print?: boolean; images?: Map<string, string> }) {
  const bounds = artworkBounds(shapes)
  return <svg className={print ? 'board-print' : 'board-preview'} xmlns="http://www.w3.org/2000/svg"
    viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`} aria-hidden="true">
    <BoardArtwork shapes={shapes} images={images} />
  </svg>
}

function MarkdownArtwork({ shapes, print, images, assets }: { shapes: BoardShape[]; print?: boolean; images?: Map<string, string>; assets?: BoardAssets }) {
  const local = useBoardImages(shapes, assets)
  return <BoardPreview shapes={shapes} print={print} images={images ?? local} />
}

export function MarkdownBoard({ children, print, images, assets }: { children?: ReactNode; print?: boolean; images?: Map<string, string>; assets?: BoardAssets }) {
  if (isValidElement<{ className?: string; children?: ReactNode }>(children) && children.props.className === `language-${boardFence}` &&
      typeof children.props.children === 'string') {
    const board = parseBoard(children.props.children)
    if (board) return <MarkdownArtwork shapes={board.shapes} print={print} images={images} assets={assets} />
  }
  return <pre>{children}</pre>
}
