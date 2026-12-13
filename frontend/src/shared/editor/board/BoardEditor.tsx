import { pinchViewport } from './touch-viewport'
import { isIOS } from '../../../platform/runtime'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { ArrowUpRight, Circle, Diamond, Ellipsis, Hand, ImagePlus, Maximize, Minus, MousePointer2, Pencil, Plus, Redo2, Square, StickyNote, Trash2, Type, Undo2 } from 'lucide-react'
import { boardColors, boardFence, isBoardBox, isBoardSide, parseBoard, type Board, type BoardArrow, type BoardBounds, type BoardBox, type BoardBoxKind, type BoardColor, type BoardEndpoint, type BoardPoint, type BoardShape } from '../../data/board'
import { key } from '../../data/model'
import { useTranslation } from '../../i18n'
import { writeClipboardText } from '../../ui/clipboard'
import { BoardArtwork } from './BoardArtwork'
import { BoardExportMenu, BoardSelectionActions, type ExportAction, type StyleAction } from './BoardControls'
import { BoardEndpointHandles, BoardGuides, BoardPorts } from './BoardHandles'
import { BoardContextMenu, type BoardAction, type BoardMenuAnchor } from './BoardContextMenu'
import { BoardActionsSheet, BoardPropertiesSheet } from './BoardActionSheets'
import { Modal } from '../../ui/primitives'
import { alignBox, type AlignmentGuide } from './alignment'
import { boardImageTypes, imageDimensions, type BoardAssets } from './board-images'
import { arrowPath, arrowPoints, artworkBounds, boxPort, boxesById, center, connectionTarget, corners, distance, normalizeRotation, pathMiddle, rotatePoint, shapeBounds } from './geometry'
import { boardLabelArea } from './label-layout'
import { duplicateShapes, includedShapes, layoutShapes, marqueeSelection, omitShapes, reorderShapes, selectionWithGroups, translateSelection, type LayerAction, type LayoutAction } from './selection'

const tools = [
  { id: 'select', label: '选择', icon: MousePointer2 },
  { id: 'pan', label: '平移画布', icon: Hand },
  { id: 'rectangle', label: '矩形', icon: Square },
  { id: 'ellipse', label: '椭圆', icon: Circle },
  { id: 'diamond', label: '菱形', icon: Diamond },
  { id: 'arrow', label: '连接箭头', icon: ArrowUpRight },
  { id: 'line-break' },
  { id: 'note', label: '便签', icon: StickyNote },
  { id: 'text', label: '文本', icon: Type },
  { id: 'pen', label: '画笔', icon: Pencil },
] as const
type Tool = Exclude<typeof tools[number]['id'], 'line-break'>
type DrawingTool = Exclude<Tool, 'select' | 'pan' | 'arrow'>
type View = BoardPoint & { scale: number }
type Preview = { changes?: BoardShape[]; guides?: AlignmentGuide[]; target?: BoardEndpoint; marquee?: BoardBounds }
type Gesture = {
  pointer: number; start: BoardPoint; screen: BoardPoint
} & (
  { kind: 'pan'; view: View } |
  { kind: 'move'; original: BoardShape[] } |
  { kind: 'resize'; original: BoardBox } |
  { kind: 'rotate'; original: BoardBox } |
  { kind: 'marquee'; selection: string[] } |
  { kind: 'connect'; arrow: BoardArrow; endpoint: 'from' | 'to'; existing: boolean } |
  { kind: 'draw'; tool: DrawingTool; id: string; color: BoardColor; points: BoardPoint[] }
)

const colorLabels: Record<BoardColor, string> = {
  neutral: '默认', blue: '蓝色', green: '绿色', yellow: '黄色', red: '红色', purple: '紫色',
}
const minZoom = .1
const maxZoom = 4
const historyLimit = 80
const minimumSize = 32

function defaultSize(kind: BoardBoxKind) {
  if (kind === 'note') return { width: 160, height: 120 }
  if (kind === 'text') return { width: 176, height: 44 }
  return { width: 150, height: kind === 'diamond' ? 100 : 78 }
}

function drawing(gesture: Extract<Gesture, { kind: 'draw' }>, at: BoardPoint, useDefault = false): BoardShape {
  const { tool, id, color, start, points } = gesture
  if (tool === 'pen') return { kind: tool, id, color, points: [...points] }
  const bounds = corners(start, at)
  return {
    kind: tool, id, color, label: '',
    ...(useDefault ? { ...start, ...defaultSize(tool) } : {
      ...bounds, width: Math.max(bounds.width, minimumSize), height: Math.max(bounds.height, minimumSize),
    }),
  }
}

function viewFor(bounds: BoardBounds, element: SVGSVGElement, empty: boolean): View {
  const { clientWidth, clientHeight } = element
  const scale = empty ? 1 : Math.min(1, (clientWidth - 36) / bounds.width, (clientHeight - 36) / bounds.height)
  const fitted = Math.max(minZoom, scale)
  const middle = center(bounds)
  return { x: clientWidth / 2 - middle.x * fitted, y: clientHeight / 2 - middle.y * fitted, scale: fitted }
}

function mergeShapes(shapes: BoardShape[], changes: BoardShape[]) {
  const pending = new Map(changes.map(shape => [shape.id, shape]))
  const current = shapes.map(shape => {
    const replacement = pending.get(shape.id)
    pending.delete(shape.id)
    return replacement ?? shape
  })
  return [...current, ...pending.values()]
}

function labelBounds(shape: BoardBox | BoardArrow, boxes: Map<string, BoardBox>) {
  if (isBoardBox(shape)) return shape
  const middle = pathMiddle(arrowPath(shape, boxes))
  return { kind: 'arrow' as const, x: middle.x - 90, y: middle.y - 29, width: 180, height: 58, label: shape.label ?? '', color: shape.color }
}

function canEditLabel(shape?: BoardShape): shape is BoardBox | BoardArrow {
  return !!shape && !shape.locked && shape.kind !== 'pen' && shape.kind !== 'image'
}

function LabelEditor({ shape, view, input, finish }: {
  shape: ReturnType<typeof labelBounds>; view: View; input: RefObject<HTMLTextAreaElement | null>; finish: (value?: string) => void
}) {
  const t = useTranslation()
  const [value, setValue] = useState(shape.label)
  const rotation = shape.kind === 'arrow' ? 0 : shape.rotation ?? 0
  const origin = rotatePoint(shape, center(shape), rotation)
  const area = boardLabelArea(shape.kind, shape.width, shape.height)
  // 画板缩小后，输入文字也不能小于屏幕上的 16px，否则 iOS 会放大整个 WebView。
  const fontSize = isIOS ? Math.max(area.text.fontSize, 16, 16 / view.scale) : area.text.fontSize
  const lineHeight = area.text.lineHeight * fontSize / area.text.fontSize
  useLayoutEffect(() => {
    const field = input.current
    if (!field) return
    field.style.overflowY = 'hidden'
    field.style.height = '0px'
    field.style.height = `${Math.min(field.scrollHeight + 2, Math.max(area.height, lineHeight) + 10)}px`
    field.style.overflowY = ''
  }, [input, value, area.width, area.height, lineHeight])
  useLayoutEffect(() => { input.current?.focus({ preventScroll: true }); input.current?.select() }, [input])

  return <div className="board-label-editor"
    style={{ left: view.x + origin.x * view.scale, top: view.y + origin.y * view.scale,
      width: shape.width, height: shape.height, transform: `scale(${view.scale}) rotate(${rotation}deg)` }}>
    <textarea ref={input} className="board-label-input" aria-label={t('编辑画板文字')} value={value}
      data-board-color={shape.color} placeholder={t('输入文字')}
      style={{ ...area.text, fontSize, lineHeight: `${lineHeight}px`, width: area.width + 14 }}
      onChange={event => setValue(event.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
          event.preventDefault()
          event.stopPropagation()
          finish(event.key === 'Escape' ? undefined : value)
        }
      }} />
  </div>
}

export default function BoardEditor({ board, change, close, assets, images, addImage, report }: {
  board: Board; change: (value: Board) => void; close: () => void; assets: BoardAssets; images: Map<string, string>
  addImage: (file: File) => Promise<string>; report: (message: string) => void
}) {
  const t = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  const canvas = useRef<SVGSVGElement>(null)
  const labelInput = useRef<HTMLTextAreaElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const replacingImage = useRef<string>(undefined)
  const shown = useRef(false)
  const spacePan = useRef(false)
  const touchPoints = useRef(new Map<number, BoardPoint>())
  const pinch = useRef<{ view: View; points: [BoardPoint, BoardPoint] } | undefined>(undefined)
  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 })
  const [tool, setTool] = useState<Tool>('select')
  const [color, setColor] = useState<BoardColor>('neutral')
  const [selectedIds, select] = useState<string[]>([])
  const [labelId, editLabel] = useState<string>()
  const [preview, setPreview] = useState<Preview>()
  const [travel, setTravel] = useState(false)
  const [contextMenu, setContextMenu] = useState<BoardMenuAnchor>()
  const [actionsOpen, setActionsOpen] = useState(false)
  const [propertiesId, setPropertiesId] = useState<string>()
  const [multiple, setMultiple] = useState(false)
  const [proportional, setProportional] = useState(false)
  const [snapAngle, setSnapAngle] = useState(false)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [contextFeedback, setContextFeedback] = useState<string>()
  const gesture = useRef<Gesture>(null)
  const [past, setPast] = useState<BoardShape[][]>([])
  const [future, setFuture] = useState<BoardShape[][]>([])
  const shapes = board.shapes
  const liveShapes = useRef(shapes)
  liveShapes.current = shapes
  const originalBoxes = useMemo(() => boxesById(shapes), [shapes])
  const currentShapes = preview?.changes ? mergeShapes(shapes, preview.changes) : shapes
  const boxes = preview?.changes?.some(isBoardBox) ? boxesById(currentShapes) : originalBoxes
  const ids = new Set(preview?.marquee && gesture.current?.kind === 'marquee'
    ? marqueeSelection(shapes, preview.marquee, gesture.current.selection) : selectedIds)
  const selection = currentShapes.filter(shape => ids.has(shape.id))
  const selected = selection.length === 1 ? selection[0] : undefined
  const targetBox = preview?.target?.box ? originalBoxes.get(preview.target.box) : undefined
  const labelShape = labelId ? shapes.find(shape => shape.id === labelId) : undefined
  const label = labelShape && labelShape.kind !== 'pen' ? labelBounds(labelShape, boxes) : undefined
  const selectedBox = selected && isBoardBox(selected) ? selected : undefined
  const selectedBounds = selectedBox ?? (selection.length ? artworkBounds(selection, 0, boxes) : undefined)
  const menuShape = contextMenu ? shapes.find(shape => shape.id === contextMenu.id) : undefined

  useEffect(() => {
    if (!contextFeedback) return
    const timeout = window.setTimeout(() => setContextFeedback(undefined), 2800)
    return () => window.clearTimeout(timeout)
  }, [contextFeedback])

  function fit() {
    if (canvas.current) setView(viewFor(artworkBounds(shapes), canvas.current, !shapes.length))
  }

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    const picker = imageInput.current
    const cancelPicker = (event: Event) => { event.stopPropagation(); replacingImage.current = undefined }
    picker?.addEventListener('cancel', cancelPicker)
    shown.current = true
    element.showModal()
    fit()
    canvas.current?.focus({ preventScroll: true })
    return () => { shown.current = false; picker?.removeEventListener('cancel', cancelPicker); element.close() }
  }, [])

  function zoom(factor: number, at?: BoardPoint) {
    const element = canvas.current
    if (!element) return
    const position = at ?? { x: element.clientWidth / 2, y: element.clientHeight / 2 }
    setView(previous => {
      const scale = Math.min(maxZoom, Math.max(minZoom, previous.scale * factor))
      const ratio = scale / previous.scale
      return { x: position.x - (position.x - previous.x) * ratio, y: position.y - (position.y - previous.y) * ratio, scale }
    })
  }

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    function scroll(event: WheelEvent) {
      if (gesture.current) return
      event.preventDefault()
      const adjustment = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 240 : 1
      if (event.metaKey || event.ctrlKey) {
        const rect = element!.getBoundingClientRect()
        zoom(Math.exp(-event.deltaY * adjustment * .006), { x: event.clientX - rect.left, y: event.clientY - rect.top })
      } else {
        setView(previous => ({ ...previous, x: previous.x - event.deltaX * adjustment, y: previous.y - event.deltaY * adjustment }))
      }
    }
    element.addEventListener('wheel', scroll, { passive: false })
    return () => element.removeEventListener('wheel', scroll)
  }, [])

  function commit(next: BoardShape[]) {
    const previous = liveShapes.current
    setPast(entries => [...entries.slice(1 - historyLimit), previous])
    setFuture([])
    liveShapes.current = next
    change({ version: 1, shapes: next })
  }

  function patch(changes: BoardShape[]) {
    if (changes.length) commit(mergeShapes(liveShapes.current, changes))
  }

  function undo(redo: boolean) {
    const source = redo ? future : past
    const next = source.at(-1)
    if (!next) return
    if (redo) {
      setFuture(source.slice(0, -1))
      setPast(entries => [...entries, shapes])
    } else {
      setPast(source.slice(0, -1))
      setFuture(entries => [...entries, shapes])
    }
    liveShapes.current = next
    change({ version: 1, shapes: next })
    editLabel(undefined)
    select(previous => previous.filter(id => next.some(shape => shape.id === id)))
  }

  function removeShapes(targets: BoardShape[]) {
    const removable = new Set(targets.filter(shape => !shape.locked).map(shape => shape.id))
    if (!removable.size) return
    commit(omitShapes(shapes, removable))
    select(selectedIds.filter(id => !removable.has(id)))
  }

  function removeSelected() { removeShapes(selection) }

  function changeColor(next: BoardColor) {
    setColor(next)
    if (tool === 'select') patch(selection.filter(shape => !shape.locked && shape.color !== next).map(shape => ({ ...shape, color: next })))
  }

  function finishLabel(value?: string) {
    if (labelShape && labelShape.kind !== 'pen' && value !== undefined && value !== (labelShape.label ?? '')) patch([{ ...labelShape, label: value }])
    editLabel(undefined)
  }

  function groupSelected(ungroup: boolean) {
    if (ungroup ? !selection.some(shape => shape.group) : selection.length < 2) return
    const group = ungroup ? undefined : key()
    patch(selection.map(shape => ({ ...shape, group })))
  }

  function toggleLock(targets = selection) {
    const locked = !targets.every(shape => shape.locked)
    patch(targets.map(shape => ({ ...shape, locked: locked || undefined })))
  }

  function duplicate(source: BoardShape[]) {
    if (!source.length) return
    const bounds = artworkBounds(source, 0, originalBoxes)
    const copies = duplicateShapes(source, { x: bounds.x + 24, y: bounds.y + 24 }, shapes)
    patch(copies)
    select(copies.map(shape => shape.id))
  }

  function duplicateSelection() { duplicate(includedShapes(shapes, ids)) }

  function changeLayer(action: LayerAction, targets = selection) {
    const movable = new Set(targets.filter(shape => !shape.locked).map(shape => shape.id))
    const sorted = reorderShapes(shapes, movable, action)
    if (sorted.some((shape, index) => shape !== shapes[index])) commit(sorted)
  }

  function styleSelection(style: StyleAction, targets = selection) {
    patch(targets.filter(shape => !shape.locked).flatMap((shape): BoardShape[] => {
      if (style === 'outline' || style === 'filled') return isBoardBox(shape) ? [{ ...shape, outline: style === 'outline' || undefined }] : []
      if (shape.kind !== 'arrow') return []
      switch (style) {
        case 'elbow': case 'straight': return [{ ...shape, route: style === 'elbow' ? 'elbow' : undefined }]
        case 'dashed': case 'solid': return [{ ...shape, dashed: style === 'dashed' || undefined }]
        case 'head-both': return [{ ...shape, heads: 'both' }]
        case 'head-none': return [{ ...shape, heads: 'none' }]
        case 'head-end': return [{ ...shape, heads: undefined }]
      }
    }))
  }

  function screenCenter() {
    return { x: ((canvas.current?.clientWidth ?? 0) / 2 - view.x) / view.scale, y: ((canvas.current?.clientHeight ?? 0) / 2 - view.y) / view.scale }
  }

  async function insertImages(files: File[], point = screenCenter()) {
    const additions: BoardBox[] = []
    for (const file of files) {
      if (!boardImageTypes.includes(file.type)) continue
      try {
        const { width, height } = await imageDimensions(file)
        if (!shown.current || !width || !height) return
        const asset = await addImage(file)
        const scale = Math.min(1, 320 / Math.max(width, height))
        const offset = additions.length * 24
        additions.push({ kind: 'image', id: key(), color: 'neutral', label: file.name, asset,
          x: point.x - width * scale / 2 + offset, y: point.y - height * scale / 2 + offset, width: width * scale, height: height * scale })
      } catch { report(t('无法插入画板图片')) }
    }
    if (!shown.current || !additions.length) return
    patch(additions)
    select(additions.map(shape => shape.id))
    setTool('select')
    canvas.current?.focus({ preventScroll: true })
  }

  async function replaceImage(id: string, file: File) {
    try {
      if (!boardImageTypes.includes(file.type)) throw new Error('Unsupported image')
      const { width, height } = await imageDimensions(file)
      if (!width || !height) throw new Error('Invalid image')
      if (!shown.current) return
      const asset = await addImage(file)
      const current = liveShapes.current.find(shape => shape.id === id)
      if (shown.current && current?.kind === 'image' && !current.locked && (current.asset !== asset || current.label !== file.name)) {
        patch([{ ...current, asset, label: file.name }])
      }
    } catch { if (shown.current) setContextFeedback(t('无法替换图片')) }
  }

  function pickImages(replacement?: string) {
    const input = imageInput.current
    if (!input) return
    replacingImage.current = replacement
    input.multiple = !replacement
    input.click()
  }

  function clipboardText(source: BoardShape[]) {
    const bounds = artworkBounds(source, 0, originalBoxes)
    const copies = duplicateShapes(source, bounds, shapes)
    return `${boardFence}\n${JSON.stringify({ version: 1, shapes: copies })}`
  }

  function writeClipboard(event: ClipboardEvent<HTMLDialogElement>) {
    if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"]') || !selectedBounds) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', clipboardText(includedShapes(shapes, ids)))
    if (event.type === 'cut') removeSelected()
  }

  function closeContextMenu() {
    setContextMenu(undefined)
    canvas.current?.focus({ preventScroll: true })
  }

  function openContextMenu(shape: BoardShape, x: number, y: number) {
    clearGesture()
    canvas.current?.focus({ preventScroll: true })
    select([shape.id])
    setTool('select')
    setContextMenu({ id: shape.id, x, y })
  }

  function startEditingLabel(shape: BoardBox | BoardArrow) {
    select(selectionWithGroups(shapes, [shape.id]))
    editLabel(shape.id)
  }

  function runBoardAction(action: BoardAction) {
    closeContextMenu()
    if (!menuShape) return
    if (action === 'copy') {
      void writeClipboardText(clipboardText([{ ...menuShape, group: undefined }]), dialog.current ?? undefined).then(
        () => setContextFeedback(t('已复制')), () => setContextFeedback(t('无法复制内容')),
      )
      return
    }
    if (action === 'download') {
      const id = menuShape.kind === 'image' ? menuShape.asset : undefined
      if (id) void import('./board-export').then(({ saveBoardOriginal }) => saveBoardOriginal(id, assets))
        .catch(() => setContextFeedback(t('无法保存原图')))
      return
    }
    if (action === 'duplicate') { duplicate([{ ...menuShape, group: undefined }]); return }
    if (action === 'toggle-lock') { toggleLock([menuShape]); return }
    if (menuShape.locked) return
    switch (action) {
      case 'edit-label': if (canEditLabel(menuShape)) startEditingLabel(menuShape); break
      case 'replace': if (menuShape.kind === 'image') pickImages(menuShape.id); break
      case 'rotate-left': case 'rotate-right':
        if (isBoardBox(menuShape)) patch([{ ...menuShape, rotation: normalizeRotation((menuShape.rotation ?? 0) + (action === 'rotate-left' ? -90 : 90)) }])
        break
      case 'delete': removeShapes([menuShape]); break
      case 'front': case 'back': case 'forward': case 'backward': changeLayer(action, [menuShape]); break
      default: styleSelection(action, [menuShape])
    }
  }

  function readClipboard(event: ClipboardEvent<HTMLDialogElement>) {
    if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"]')) return
    const files = [...event.clipboardData.files].filter(file => boardImageTypes.includes(file.type))
    const text = event.clipboardData.getData('text/plain')
    if (!files.length && !text) return
    event.preventDefault()
    const point = screenCenter()
    if (files.length) { void insertImages(files, point); return }
    pasteContent(text)
  }

  // 系统粘贴、按钮读取和手动粘贴入口使用同一解析与撤销路径。
  function pasteContent(text: string) {
    const point = screenCenter()
    const copied = text.startsWith(`${boardFence}\n`) ? parseBoard(text.slice(boardFence.length + 1)) : undefined
    if (copied?.shapes.length) {
      const origin = selectedBounds ? { x: selectedBounds.x + 24, y: selectedBounds.y + 24 } : point
      const copies = duplicateShapes(copied.shapes, origin)
      patch(copies)
      select(copies.map(shape => shape.id))
    } else if (text.trim()) {
      const size = defaultSize('text')
      const shape: BoardBox = { ...point, ...size, id: key(), label: text, kind: 'text', color }
      patch([shape])
      select([shape.id])
    }
  }

  async function copySelection(cut = false) {
    const copiedIds = new Set(ids)
    try {
      await writeClipboardText(clipboardText(includedShapes(shapes, copiedIds)), dialog.current ?? undefined)
      if (!shown.current) return
      if (cut) {
        const removable = new Set(liveShapes.current.filter(shape => copiedIds.has(shape.id) && !shape.locked).map(shape => shape.id))
        if (removable.size) commit(omitShapes(liveShapes.current, removable))
        select(previous => previous.filter(id => !removable.has(id)))
      }
      setContextFeedback(t(cut ? '已剪切' : '已复制'))
    } catch { setContextFeedback(t('无法复制内容')) }
  }

  async function pasteFromButton() {
    try {
      if (!navigator.clipboard?.readText) throw new Error('Clipboard unavailable')
      const text = await navigator.clipboard.readText()
      if (shown.current && text) pasteContent(text)
      else if (shown.current) setPasteOpen(true)
    } catch { if (shown.current) setPasteOpen(true) }
  }

  async function saveArt(action: ExportAction) {
    if (!canvas.current) return
    const element = canvas.current
    const source = action.selection ? includedShapes(shapes, ids) : shapes
    if (!source.length) return
    try {
      const { exportBoard, saveBoardImage } = await import('./board-export')
      await saveBoardImage(await exportBoard(element, source, shapes, assets, action.format), action.format)
    } catch { report(t('无法导出画板')) }
  }

  function finishBoard() {
    if (labelInput.current) finishLabel(labelInput.current.value)
    close()
  }

  function coords(event: { currentTarget: Element; clientX: number; clientY: number }) {
    const rect = event.currentTarget.getBoundingClientRect()
    const screen = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    return { screen, world: { x: (screen.x - view.x) / view.scale, y: (screen.y - view.y) / view.scale } }
  }

  function shapeOf(target: EventTarget | null) {
    const id = target instanceof Element ? target.closest('[data-shape-id]')?.getAttribute('data-shape-id') : null
    return shapes.find(shape => shape.id === id)
  }

  function hitBox(event: PointerEvent<SVGSVGElement>) {
    for (const element of document.elementsFromPoint(event.clientX, event.clientY)) {
      const id = element.closest('[data-shape-id]')?.getAttribute('data-shape-id')
      const box = id ? originalBoxes.get(id) : undefined
      if (box) return box
    }
  }

  function newArrow(from: BoardEndpoint): BoardArrow {
    return { kind: 'arrow', id: key(), color, from, to: { x: from.x, y: from.y } }
  }

  function begin(event: PointerEvent<SVGSVGElement>) {
    if (event.pointerType === 'touch') {
      if (touchPoints.current.size >= 2) { event.preventDefault(); return }
      touchPoints.current.set(event.pointerId, coords(event).screen)
      if (touchPoints.current.size >= 2) {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        clearGesture()
        pinch.current ??= { view, points: [...touchPoints.current.values()].slice(0, 2) as [BoardPoint, BoardPoint] }
        return
      }
    }
    if (gesture.current || (event.button !== 0 && event.button !== 1)) return
    if (event.button === 0 && event.ctrlKey && /Mac/i.test(navigator.platform)) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    const { screen, world } = coords(event)
    const hit = shapeOf(event.target)
    const base = { pointer: event.pointerId, start: world, screen }
    const element = event.target instanceof Element ? event.target : undefined
    if (event.button === 1 || tool === 'pan' || spacePan.current) {
      gesture.current = { ...base, kind: 'pan', view }
      setTravel(true)
    } else if (tool === 'select') {
      const side = element?.closest('[data-board-port]')?.getAttribute('data-board-port')
      const endpoint = element?.closest('[data-board-endpoint]')?.getAttribute('data-board-endpoint')
      if (selectedBox && !selectedBox.locked && isBoardSide(side)) {
        gesture.current = { ...base, kind: 'connect', arrow: newArrow(boxPort(selectedBox, side)), endpoint: 'to', existing: false }
      } else if (selected?.kind === 'arrow' && !selected.locked && (endpoint === 'from' || endpoint === 'to')) {
        gesture.current = { ...base, kind: 'connect', arrow: selected, endpoint, existing: true }
      } else if (selectedBox && !selectedBox.locked && element?.closest('[data-board-rotate]')) {
        gesture.current = { ...base, kind: 'rotate', original: selectedBox }
      } else if (element?.hasAttribute('data-board-resize') && selectedBox && !selectedBox.locked) {
        gesture.current = { ...base, kind: 'resize', original: selectedBox }
      } else if (hit) {
        const members = selectionWithGroups(shapes, [hit.id])
        if (event.shiftKey || multiple) {
          const updated = new Set(selectedIds)
          if (members.every(id => updated.has(id))) members.forEach(id => updated.delete(id))
          else members.forEach(id => updated.add(id))
          select([...updated])
          return
        }
        const next = ids.has(hit.id) ? selectedIds : members
        select(next)
        if (hit.locked) return
        const moving = new Set(next)
        gesture.current = { ...base, kind: 'move', original: shapes.filter(shape => moving.has(shape.id) && !shape.locked) }
      } else {
        const selection = event.shiftKey || multiple ? selectedIds : []
        select(selection)
        gesture.current = { ...base, kind: 'marquee', selection }
      }
    } else if (tool === 'arrow') {
      select([])
      const from = hit && isBoardBox(hit) ? { ...world, box: hit.id } : world
      gesture.current = { ...base, kind: 'connect', arrow: newArrow(from), endpoint: 'to', existing: false }
    } else {
      select([])
      gesture.current = { ...base, kind: 'draw', tool, id: key(), color: tool === 'note' && color === 'neutral' ? 'yellow' : color,
        points: [world] }
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function connector(active: Extract<Gesture, { kind: 'connect' }>, world: BoardPoint, event: PointerEvent<SVGSVGElement>): Preview {
    const otherEnd = active.endpoint === 'to' ? 'from' : 'to'
    const opposite = arrowPoints(active.arrow, originalBoxes)[otherEnd === 'from' ? 0 : 1]
    const target = connectionTarget(world, opposite, originalBoxes, hitBox(event), active.arrow[otherEnd].box, 13 / view.scale)
    return { changes: [{ ...active.arrow, [active.endpoint]: target }], target }
  }

  function frame(active: Exclude<Gesture, { kind: 'pan' }>, world: BoardPoint, event: PointerEvent<SVGSVGElement>): Preview {
    if (active.kind === 'connect') return connector(active, world, event)
    if (active.kind === 'marquee') return { marquee: corners(active.start, world) }
    if (active.kind === 'draw') {
      if (active.tool === 'pen' && distance(active.points[active.points.length - 1], world) * view.scale > 1.5) active.points.push(world)
      return { changes: [drawing(active, world)] }
    }
    const dx = world.x - active.start.x
    const dy = world.y - active.start.y
    if (active.kind === 'rotate') {
      const middle = center(active.original)
      const angle = (point: BoardPoint) => Math.atan2(point.y - middle.y, point.x - middle.x) * 180 / Math.PI
      const degrees = (active.original.rotation ?? 0) + angle(world) - angle(active.start)
      const rotation = event.shiftKey || snapAngle ? Math.round(degrees / 15) * 15 : degrees
      return { changes: [{ ...active.original, rotation: normalizeRotation(rotation) }] }
    }
    if (active.kind === 'resize') {
      const original = active.original
      const rotation = original.rotation ?? 0
      const local = rotatePoint({ x: dx, y: dy }, { x: 0, y: 0 }, -rotation)
      let width = Math.max(minimumSize, original.width + local.x)
      let height = Math.max(minimumSize, original.height + local.y)
      if (event.shiftKey || proportional || original.kind === 'image') {
        const factor = Math.abs(local.x / original.width) > Math.abs(local.y / original.height) ? width / original.width : height / original.height
        const scale = Math.max(factor, minimumSize / Math.min(original.width, original.height))
        width = original.width * scale
        height = original.height * scale
      }
      const moved = rotatePoint({ x: (width - original.width) / 2, y: (height - original.height) / 2 }, { x: 0, y: 0 }, rotation)
      const shape = { ...original, x: original.x + moved.x - (width - original.width) / 2, y: original.y + moved.y - (height - original.height) / 2, width, height }
      if (rotation || event.altKey || event.shiftKey || proportional || original.kind === 'image') return { changes: [shape] }
      const others = [...originalBoxes.values()].filter(box => box.id !== shape.id)
      const aligned = alignBox(shape, others, 7 / view.scale, minimumSize)
      return { changes: [aligned.shape], guides: aligned.guides }
    }
    const movingBoxes = active.original.filter(isBoardBox)
    if (event.altKey || !movingBoxes.length) return { changes: translateSelection(active.original, dx, dy, originalBoxes) }
    const moving = new Set(movingBoxes.map(box => box.id))
    const others = [...originalBoxes.values()].filter(box => !moving.has(box.id)).map(box => ({ ...box, ...shapeBounds(box, originalBoxes) }))
    const bounds = artworkBounds(movingBoxes, 0, originalBoxes)
    const aligned = alignBox({ ...bounds, x: bounds.x + dx, y: bounds.y + dy }, others, 7 / view.scale)
    return { changes: translateSelection(active.original, aligned.shape.x - bounds.x, aligned.shape.y - bounds.y, originalBoxes), guides: aligned.guides }
  }

  function drag(event: PointerEvent<SVGSVGElement>) {
    if (event.pointerType === 'touch' && touchPoints.current.has(event.pointerId)) {
      touchPoints.current.set(event.pointerId, coords(event).screen)
      if (pinch.current && touchPoints.current.size >= 2) {
        event.preventDefault()
        const current = [...touchPoints.current.values()].slice(0, 2) as [BoardPoint, BoardPoint]
        setView(pinchViewport(pinch.current.view, pinch.current.points, current, minZoom, maxZoom))
        return
      }
    }
    const active = gesture.current
    if (!active || active.pointer !== event.pointerId) return
    const { screen, world } = coords(event)
    if (active.kind === 'pan') {
      setView({ ...active.view, x: active.view.x + screen.x - active.screen.x, y: active.view.y + screen.y - active.screen.y })
    } else if (active.kind === 'draw' || distance(active.screen, screen) > 4 || preview) {
      setPreview(frame(active, world, event))
    }
  }

  function clearGesture() {
    gesture.current = null
    setPreview(undefined)
    setTravel(false)
  }

  function releaseTouch(event: PointerEvent<SVGSVGElement>) {
    const zooming = !!pinch.current
    touchPoints.current.delete(event.pointerId)
    if (touchPoints.current.size < 2) pinch.current = undefined
    return zooming
  }

  function end(event: PointerEvent<SVGSVGElement>) {
    if (releaseTouch(event)) { clearGesture(); return }
    const active = gesture.current
    if (!active || active.pointer !== event.pointerId) return
    const { screen, world } = coords(event)
    const moved = distance(active.screen, screen) > 4
    clearGesture()
    if (active.kind === 'pan') return
    if (active.kind === 'marquee') {
      if (moved) select(marqueeSelection(shapes, corners(active.start, world), active.selection))
      return
    }
    if (!moved && active.kind !== 'draw') return
    const changes = active.kind === 'draw' && active.tool !== 'pen'
      ? [drawing(active, world, !moved)] : frame(active, world, event).changes ?? []
    patch(changes)
    if (!(active.kind === 'draw' || active.kind === 'connect' && !active.existing)) return
    const next = changes[0]
    if (!next) return
    select([next.id])
    if (active.kind === 'draw' && active.tool === 'pen') return
    setTool('select')
    if (active.kind === 'draw' && (active.tool === 'text' || active.tool === 'note')) editLabel(next.id)
  }

  function keyboard(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.target instanceof Element && event.target.closest('.board-actions-dialog, .board-properties-dialog, .board-paste-dialog')) return
    if (event.target instanceof HTMLTextAreaElement || event.nativeEvent.isComposing) return
    if ((event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) && event.target === canvas.current && selected) {
      const bounds = canvas.current.querySelector(`[data-shape-id="${CSS.escape(selected.id)}"]`)?.getBoundingClientRect()
      if (bounds) {
        event.preventDefault()
        openContextMenu(selected, bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)
        return
      }
    }
    const openMenu = event.currentTarget.querySelector<HTMLDetailsElement>('.board-menu[open]')
    if (event.key === 'Escape' && openMenu) {
      event.preventDefault()
      openMenu.open = false
      openMenu.querySelector('summary')?.focus()
      return
    }
    const key = event.key.toLowerCase()
    const command = event.metaKey || event.ctrlKey
    if (command && !event.altKey && ['z', 'y', 'a', 'd', 'g'].includes(key)) {
      event.preventDefault()
      switch (key) {
        case 'z': undo(event.shiftKey); break
        case 'y': undo(true); break
        case 'a': select(shapes.map(shape => shape.id)); break
        case 'd': duplicateSelection(); break
        case 'g': groupSelected(event.shiftKey); break
      }
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      removeSelected()
    } else if (event.key === 'Enter' && event.target === canvas.current && canEditLabel(selected)) {
      event.preventDefault()
      startEditingLabel(selected)
    } else if (event.key === ' ' && event.target === canvas.current) {
      event.preventDefault()
      spacePan.current = true
    } else if (event.key.startsWith('Arrow') && event.target === canvas.current && selection.length) {
      event.preventDefault()
      const step = event.shiftKey ? 10 : 1
      const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
      const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
      patch(translateSelection(selection, dx, dy, originalBoxes))
    } else if (event.key === 'Escape' && (gesture.current || selectedIds.length || tool !== 'select')) {
      event.preventDefault()
      clearGesture()
      select([])
      setTool('select')
    }
  }

  const grid = Math.max(10, 24 * view.scale)
  const outlinePad = 5 / view.scale
  const rotateCenter = selectedBox && center(selectedBox)
  const rotateTransform = selectedBox?.rotation && rotateCenter ? `rotate(${selectedBox.rotation} ${rotateCenter.x} ${rotateCenter.y})` : undefined
  return <dialog className="modal board-dialog" aria-label={t('画板')} ref={dialog}
    onCancel={event => { event.preventDefault(); if (contextMenu) closeContextMenu(); else finishBoard() }} onKeyDown={keyboard}
    onContextMenu={event => { if (!(event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"]'))) event.preventDefault() }}
    onKeyUp={event => { if (event.key === ' ') spacePan.current = false }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) spacePan.current = false }}
    onWheelCapture={event => {
      if (contextMenu && event.target instanceof Element && !event.target.closest('.board-context-menu')) setContextMenu(undefined)
    }}
    onCopy={writeClipboard} onCut={writeClipboard} onPaste={readClipboard}
    onPointerDownCapture={event => {
      // 点按工具栏按钮后，WKWebView 可能仍保留文本框焦点。
      if (!(event.target instanceof Element)) return
      if (event.target.closest('button, summary')) labelInput.current?.blur()
      if (!event.target.closest('.board-menu')) event.currentTarget.querySelector('.board-menu[open]')?.removeAttribute('open')
      if (contextMenu && !event.target.closest('.board-context-menu')) setContextMenu(undefined)
    }}>
    <header className="board-header">
      <h2>{t('画板')}</h2>
      <div className="board-header-actions">
        <button type="button" className="icon-button" title={t('撤销')} aria-label={t('撤销')} disabled={!past.length} onClick={() => undo(false)}><Undo2 size={18} /></button>
        <button type="button" className="icon-button" title={t('重做')} aria-label={t('重做')} disabled={!future.length} onClick={() => undo(true)}><Redo2 size={18} /></button>
        <button type="button" className="icon-button" title={t('删除选中元素')} aria-label={t('删除选中元素')} disabled={!selection.some(shape => !shape.locked)} onClick={removeSelected}><Trash2 size={17} /></button>
        {/* 触屏不能依赖右键；复用同一元素菜单，锁定元素也能从这里解锁。 */}
        <button type="button" className="icon-button" title={t('画板操作')} aria-label={t('画板操作')}
          aria-expanded={actionsOpen} onClick={() => { setContextMenu(undefined); setActionsOpen(true) }}><Ellipsis size={18} /></button>
        <BoardExportMenu selected={!!selection.length} empty={!shapes.length} run={saveArt} />
        <button type="button" className="board-done" onClick={finishBoard}>{t('完成')}</button>
      </div>
    </header>
    <div className="board-stage" style={{ backgroundSize: `${grid}px ${grid}px`, backgroundPosition: `${view.x - grid / 2}px ${view.y - grid / 2}px` }}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }}
      onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); void insertImages([...event.dataTransfer.files], coords(event).world) } }}>
      <svg className="board-canvas" data-tool={tool} data-panning={travel || undefined} ref={canvas} tabIndex={0}
        role="group" aria-label={t('画布')} onPointerDown={begin} onPointerMove={drag} onPointerUp={end}
        onContextMenu={event => {
          const hit = shapeOf(event.target)
          if (hit) openContextMenu(hit, event.clientX, event.clientY)
          else setContextMenu(undefined)
        }}
        onPointerCancel={event => { releaseTouch(event); clearGesture() }} onLostPointerCapture={event => { releaseTouch(event); clearGesture() }} onDoubleClick={event => {
          if (tool !== 'select' || multiple) return
          const hit = shapeOf(event.target) ?? shapeOf(document.elementFromPoint(event.clientX, event.clientY))
          if (canEditLabel(hit)) startEditingLabel(hit)
        }}>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
          <BoardArtwork shapes={currentShapes} editingLabel={labelId} connectTarget={targetBox?.id} images={images} interactive />
          {preview?.guides?.length ? <BoardGuides guides={preview.guides} /> : null}
          {preview?.marquee && <rect className="board-marquee" {...preview.marquee} vectorEffect="non-scaling-stroke" />}
          {selectedBounds && !label && <g className="board-selection" data-board-locked={selected?.locked || undefined} transform={rotateTransform}>
            <rect x={selectedBounds.x - outlinePad} y={selectedBounds.y - outlinePad}
              width={selectedBounds.width + outlinePad * 2} height={selectedBounds.height + outlinePad * 2}
              rx={3 / view.scale} vectorEffect="non-scaling-stroke" />
            {selectedBox && !selectedBox.locked && tool === 'select' && !multiple && <>
              <rect data-board-resize="" x={selectedBox.x + selectedBox.width} y={selectedBox.y + selectedBox.height}
                width={10 / view.scale} height={10 / view.scale} vectorEffect="non-scaling-stroke" />
              <g data-board-rotate="">
                <title>{t('旋转图形')}</title>
                <line x1={selectedBox.x - outlinePad} x2={selectedBox.x - outlinePad} y1={selectedBox.y + selectedBox.height + outlinePad}
                  y2={selectedBox.y + selectedBox.height + 23 / view.scale} vectorEffect="non-scaling-stroke" />
                <circle className="board-handle-hit" cx={selectedBox.x - outlinePad} cy={selectedBox.y + selectedBox.height + 23 / view.scale} r={9 / view.scale} />
                <circle className="board-port" cx={selectedBox.x - outlinePad} cy={selectedBox.y + selectedBox.height + 23 / view.scale} r={4 / view.scale} vectorEffect="non-scaling-stroke" />
              </g>
            </>}
          </g>}
          {tool === 'select' && !multiple && !label && !preview && selected && !selected.locked && (isBoardBox(selected)
            ? <BoardPorts box={selected} scale={view.scale} title={t('拖出连接线')} />
            : selected.kind === 'arrow' && <BoardEndpointHandles points={arrowPoints(selected, boxes)} scale={view.scale} title={t('拖动端点重新连接')} />)}
          {targetBox && preview?.target?.side && <BoardPorts box={targetBox} scale={view.scale} title="" target={preview.target.side} />}
        </g>
      </svg>
      {label && <LabelEditor key={labelId} shape={label} view={view} input={labelInput} finish={finishLabel} />}
      {multiple && <div className="board-multi-status"><span>{t('已选择 {0} 项', selection.length)}</span><button type="button" onClick={() => setMultiple(false)}>{t('完成多选')}</button></div>}
      <BoardSelectionActions selection={selection} duplicate={duplicateSelection} group={() => groupSelected(false)} ungroup={() => groupSelected(true)}
        toggleLock={toggleLock} layout={(action: LayoutAction) => patch(layoutShapes(selection, action))} layer={changeLayer} style={styleSelection} />
      <div className="board-tools" role="group" aria-label={t('画板工具')}>
        {tools.map(item => item.id === 'line-break' ? <span key={item.id} className="board-tool-divider" aria-hidden="true" />
          : <button key={item.id} type="button" className="icon-button" aria-label={t(item.label)} title={t(item.label)}
            aria-pressed={tool === item.id} onClick={() => { setTool(item.id); canvas.current?.focus({ preventScroll: true }) }}>
            <item.icon size={19} />
          </button>)}
        <button type="button" className="icon-button" aria-label={t('插入图片')} title={t('插入图片')} onClick={() => pickImages()}><ImagePlus size={18} /></button>
        <input type="file" ref={imageInput} hidden accept={boardImageTypes.join(',')} multiple
          onChange={event => {
            const files = [...event.currentTarget.files ?? []]
            const replacement = replacingImage.current
            replacingImage.current = undefined
            event.currentTarget.value = ''
            if (replacement) { if (files[0]) void replaceImage(replacement, files[0]) }
            else void insertImages(files)
          }} />
      </div>
      <div className="board-colors" role="group" aria-label={t('画板颜色')}>
        {boardColors.map(item => <button key={item} type="button" data-board-color={item} className="board-swatch"
          aria-label={t(colorLabels[item])} title={t(colorLabels[item])}
          aria-pressed={(tool === 'select' ? selected?.color ?? color : color) === item} onClick={() => changeColor(item)} />)}
      </div>
      <div className="board-zoom" role="group" aria-label={t('画布缩放')}>
        <button type="button" className="icon-button" title={t('缩小')} aria-label={t('缩小')} onClick={() => zoom(1 / 1.25)}><Minus size={16} /></button>
        <span>{Math.round(view.scale * 100)}%</span>
        <button type="button" className="icon-button" title={t('放大')} aria-label={t('放大')} onClick={() => zoom(1.25)}><Plus size={16} /></button>
        <button type="button" className="icon-button" title={t('适应画布')} aria-label={t('适应画布')} onClick={fit}><Maximize size={16} /></button>
      </div>
      {contextFeedback && <div className="board-context-feedback" role="status">{contextFeedback}</div>}
    </div>
    {contextMenu && menuShape && <BoardContextMenu anchor={contextMenu} shape={menuShape}
      downloadable={menuShape.kind === 'image' && !!menuShape.asset && boardImageTypes.includes(assets[menuShape.asset]?.type ?? '')}
      run={runBoardAction} close={closeContextMenu} />}
    {actionsOpen && <BoardActionsSheet close={() => setActionsOpen(false)} multiple={multiple} toggleMultiple={() => { setMultiple(!multiple); setTool('select') }}
      proportional={proportional} toggleProportional={() => setProportional(!proportional)} snap={snapAngle} toggleSnap={() => setSnapAngle(!snapAngle)}
      canMove={selection.some(shape => !shape.locked)} nudge={(x, y) => patch(translateSelection(selection, x, y, originalBoxes))}
      commands={[
        { label: '全选', disabled: !shapes.length, run: () => { select(shapes.map(shape => shape.id)); setTool('select') } },
        { label: '取消选择', disabled: !selection.length, run: () => select([]) },
        { label: '复制', disabled: !selection.length, run: () => void copySelection() },
        { label: '剪切', disabled: !selection.some(shape => !shape.locked), run: () => void copySelection(true) },
        { label: '粘贴', run: () => void pasteFromButton() },
        { label: '创建副本', disabled: !selection.length, run: duplicateSelection },
        { label: '编辑文字', disabled: !selected || !canEditLabel(selected) || !!selected.locked, run: () => { if (selected && canEditLabel(selected)) startEditingLabel(selected) } },
        { label: '尺寸与位置', disabled: !selectedBox || !!selectedBox.locked, run: () => setPropertiesId(selectedBox?.id) },
        { label: '元素菜单', disabled: !selected, run: () => { if (selected && canvas.current) { const bounds = canvas.current.getBoundingClientRect(); openContextMenu(selected, bounds.left + 20, bounds.top + 20) } } },
      ]} />}
    {propertiesId && (() => { const shape = shapes.find(shape => shape.id === propertiesId); return shape && isBoardBox(shape) && !shape.locked
      ? <BoardPropertiesSheet shape={shape} close={() => setPropertiesId(undefined)} save={value => patch([{ ...value, rotation: normalizeRotation(value.rotation ?? 0) }])} /> : null })()}
    {pasteOpen && <Modal title={t('粘贴到画板')} presentation="sheet" fitContent className="board-paste-dialog" close={() => { setPasteOpen(false); setPasteText('') }}>{dismiss => <>
      <form className="form-stack" onSubmit={event => { event.preventDefault(); pasteContent(pasteText); dismiss() }}>
        <label>{t('长按输入框并选择系统“粘贴”，然后点插入。')}<textarea rows={4} aria-label={t('粘贴内容')} value={pasteText} onChange={event => setPasteText(event.target.value)} /></label>
        <button className="primary" type="submit" disabled={!pasteText.trim()}>{t('插入')}</button>
      </form>
    </>}</Modal>}
  </dialog>
}
