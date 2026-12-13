import { ChevronDown, CopyPlus, Download, Group, Layers, LayoutGrid, Lock, SlidersHorizontal, Ungroup, Unlock } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { isBoardBox, type BoardArrow, type BoardShape } from '../../data/board'
import { useTranslation } from '../../i18n'
import type { LayerAction, LayoutAction } from './selection'

type Item<T> = { value: T; label: string; disabled?: boolean }
export type StyleAction = 'straight' | 'elbow' | 'solid' | 'dashed' | 'head-end' | 'head-both' | 'head-none' | 'filled' | 'outline'
export type ExportAction = { format: 'png' | 'svg'; selection: boolean; pixelRatio?: 1 | 2 }

const layouts: Item<LayoutAction>[] = [
  { value: 'left', label: '左对齐' }, { value: 'center', label: '水平居中' }, { value: 'right', label: '右对齐' },
  { value: 'top', label: '顶端对齐' }, { value: 'middle', label: '垂直居中' }, { value: 'bottom', label: '底端对齐' },
  { value: 'horizontal', label: '水平等间距' }, { value: 'vertical', label: '垂直等间距' },
  { value: 'width', label: '统一宽度' }, { value: 'height', label: '等高' }, { value: 'size', label: '相同大小' }, { value: 'tidy', label: '整理为网格' },
]
export const boardLayers: Item<LayerAction>[] = [
  { value: 'front', label: '置于顶层' }, { value: 'forward', label: '上移一层' },
  { value: 'backward', label: '下移一层' }, { value: 'back', label: '置于底层' },
]
const arrowStyles: Item<StyleAction>[] = [
  { value: 'straight', label: '直线' }, { value: 'elbow', label: '直角连线' },
  { value: 'solid', label: '实线' }, { value: 'dashed', label: '虚线' },
  { value: 'head-none', label: '无箭头' }, { value: 'head-end', label: '单向箭头' }, { value: 'head-both', label: '双向箭头' },
]
const boxStyles: Item<StyleAction>[] = [{ value: 'filled', label: '填充' }, { value: 'outline', label: '仅边框' }]

export function boardStyles(kind: BoardShape['kind']) {
  if (kind === 'arrow') return arrowStyles
  if (kind === 'rectangle' || kind === 'ellipse' || kind === 'diamond' || kind === 'note') return boxStyles
  return []
}

function BoardMenu<T>({ label, icon, items, run, pressed }: {
  label: string; icon: ReactNode; items: Item<T>[]; run: (value: T) => void; pressed?: (value: T) => boolean
}) {
  const t = useTranslation()
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const list = panel.current
    const details = list?.closest('details')
    const dialog = details?.closest('dialog')
    if (!open || !list || !details || !dialog) return
    const viewport = window.visualViewport
    function place() {
      if (!list || !details || !dialog) return
      // 选区菜单不能翻到标题栏下面；标题栏本身的导出菜单使用整个弹窗边界。
      const bounds = (details.closest('.board-stage') ?? dialog).getBoundingClientRect()
      const anchor = details.getBoundingClientRect()
      const top = Math.max(bounds.top, viewport?.offsetTop ?? 0) + 8
      const bottom = Math.min(bounds.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight)) - 8
      const left = Math.max(bounds.left, viewport?.offsetLeft ?? 0) + 8
      const right = Math.min(bounds.right, (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth)) - 8
      const below = bottom - anchor.bottom - 5
      const above = anchor.top - top - 5
      const upwards = below < Math.min(356, list.scrollHeight + 2) && above > below
      // 菜单仍在画板的模态层内，限制在可视区域，避免被 dialog 的裁切边界截断。
      list.style.maxWidth = `${Math.max(0, right - left)}px`
      list.style.maxHeight = `${Math.max(0, Math.min(356, upwards ? above : below))}px`
      list.style.left = `${Math.max(left, Math.min(anchor.right - list.offsetWidth, right - list.offsetWidth)) - anchor.left}px`
      list.style.right = 'auto'
      list.style.top = `${upwards ? -5 - list.offsetHeight : anchor.height + 5}px`
    }
    place()
    const resize = new ResizeObserver(place)
    resize.observe(dialog)
    resize.observe(details)
    resize.observe(list)
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    return () => { resize.disconnect(); viewport?.removeEventListener('resize', place); viewport?.removeEventListener('scroll', place) }
  }, [open])
  return <details className="board-menu" onToggle={event => {
    const menu = event.currentTarget
    setOpen(menu.open)
    if (menu.open) for (const other of menu.closest('.board-dialog')?.querySelectorAll<HTMLDetailsElement>('.board-menu[open]') ?? []) {
      if (other !== menu) other.open = false
    }
  }}>
    <summary title={t(label)} aria-label={t(label)}>{icon}<ChevronDown size={12} /></summary>
    <div className="board-menu-list" ref={panel}>
      {items.map(({ value, label, disabled }) => <button key={label} type="button" disabled={disabled} aria-pressed={pressed?.(value)}
        onClick={event => {
          event.currentTarget.closest('details')?.removeAttribute('open')
          run(value)
        }}>{t(label)}</button>)}
    </div>
  </details>
}

export function BoardExportMenu({ selected, empty, run }: { selected: boolean; empty: boolean; run: (action: ExportAction) => void }) {
  if (empty) return null
  return <BoardMenu label="导出画板" icon={<Download size={16} />} run={run} items={[
    { value: { format: 'png', selection: false, pixelRatio: 2 }, label: '全画板 PNG · 2×' },
    { value: { format: 'png', selection: false, pixelRatio: 1 }, label: '全画板 PNG · 1×' },
    { value: { format: 'svg', selection: false }, label: '全画板 SVG' },
    { value: { format: 'png', selection: true, pixelRatio: 2 }, label: '选中内容 PNG · 2×', disabled: !selected },
    { value: { format: 'png', selection: true, pixelRatio: 1 }, label: '选中内容 PNG · 1×', disabled: !selected },
    { value: { format: 'svg', selection: true }, label: '选中内容 SVG', disabled: !selected },
  ]} />
}

export function BoardSelectionActions({ selection, duplicate, group, ungroup, toggleLock, layout, layer, style }: {
  selection: BoardShape[]; duplicate: () => void; group: () => void; ungroup: () => void; toggleLock: () => void
  layout: (action: LayoutAction) => void; layer: (action: LayerAction) => void; style: (action: StyleAction) => void
}) {
  const t = useTranslation()
  if (!selection.length) return null
  const selectedBoxes = selection.filter(isBoardBox)
  const canLayOut = selectedBoxes.filter(shape => !shape.locked).length
  const arrows = selection.filter((shape): shape is BoardArrow => shape.kind === 'arrow' && !shape.locked)
  const boxes = selectedBoxes.filter(shape => shape.kind !== 'image' && shape.kind !== 'text' && !shape.locked)
  const grouped = selection.some(shape => shape.group)
  const oneGroup = !!selection[0].group && selection.every(shape => shape.group === selection[0].group)
  const allLocked = selection.every(shape => shape.locked)

  function pressed(action: StyleAction) {
    switch (action) {
      case 'straight': return arrows.every(arrow => !arrow.route)
      case 'elbow': return arrows.every(arrow => arrow.route === 'elbow')
      case 'solid': return arrows.every(arrow => !arrow.dashed)
      case 'dashed': return arrows.every(arrow => arrow.dashed)
      case 'head-none': return arrows.every(arrow => arrow.heads === 'none')
      case 'head-end': return arrows.every(arrow => !arrow.heads)
      case 'head-both': return arrows.every(arrow => arrow.heads === 'both')
      case 'filled': return boxes.every(box => !box.outline)
      case 'outline': return boxes.every(box => box.outline)
    }
  }
  return <div className="board-selection-actions" role="group" aria-label={t('画板选区操作')}>
    <button type="button" className="icon-button" title={t('复制为副本')} aria-label={t('复制为副本')} onClick={duplicate}><CopyPlus size={17} /></button>
    {selection.length > 1 && !oneGroup && <button type="button" className="icon-button" title={t('编组')} aria-label={t('编组')} onClick={group}><Group size={17} /></button>}
    {grouped && <button type="button" className="icon-button" title={t('取消编组')} aria-label={t('取消编组')} onClick={ungroup}><Ungroup size={17} /></button>}
    <button type="button" className="icon-button" title={t(allLocked ? '解锁' : '锁定')} aria-label={t(allLocked ? '解锁' : '锁定')} onClick={toggleLock}>
      {allLocked ? <Unlock size={16} /> : <Lock size={16} />}</button>
    <BoardMenu label="层级" icon={<Layers size={16} />} items={boardLayers} run={layer} />
    {canLayOut >= 2 && <BoardMenu label="批量排版" icon={<LayoutGrid size={16} />} items={layouts.map(item => ({
      ...item, disabled: canLayOut < 3 && (item.value === 'horizontal' || item.value === 'vertical'),
    }))} run={layout} />}
    {!!(arrows.length || boxes.length) && <BoardMenu label="图形与连线样式" icon={<SlidersHorizontal size={16} />}
      items={[...(arrows.length ? arrowStyles : []), ...(boxes.length ? boxStyles : [])]} run={style} pressed={pressed} />}
  </div>
}
