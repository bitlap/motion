import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowLeft, ChevronRight, Copy, CopyPlus, Download, ImageUp, Layers, Lock, Pencil, RotateCcw, RotateCw, SlidersHorizontal, Trash2, Unlock } from 'lucide-react'
import { isBoardBox, type BoardShape } from '../../data/board'
import { useTranslation } from '../../i18n'
import { boardLayers, boardStyles, type StyleAction } from './BoardControls'
import type { LayerAction } from './selection'

export type BoardAction = 'copy' | 'duplicate' | 'edit-label' | 'replace' | 'download' | 'rotate-left' | 'rotate-right' | 'toggle-lock' | 'delete' | LayerAction | StyleAction
export type BoardMenuAnchor = { id: string; x: number; y: number }
type Submenu = 'layers' | 'style'

export function BoardContextMenu({ anchor, shape, downloadable, run, close }: {
  anchor: BoardMenuAnchor; shape: BoardShape; downloadable: boolean; run: (action: BoardAction) => void; close: () => void
}) {
  const t = useTranslation()
  const panel = useRef<HTMLDivElement>(null)
  const [submenu, setSubmenu] = useState<Submenu>()
  const { locked, kind } = shape
  const image = kind === 'image'
  const styles = boardStyles(kind)
  const menuName = image ? '图片操作' : kind === 'arrow' ? '连线操作' : kind === 'pen' ? '手绘操作' : '图形操作'

  useLayoutEffect(() => {
    const menu = panel.current
    const dialog = menu?.closest('dialog')
    if (!menu || !dialog) return

    function place() {
      if (!menu || !dialog) return
      const margin = 6
      const bounds = dialog.getBoundingClientRect()
      menu.style.maxHeight = `${dialog.clientHeight - margin * 2}px`
      menu.style.left = `${Math.max(margin, Math.min(anchor.x - bounds.left - dialog.clientLeft, dialog.clientWidth - menu.offsetWidth - margin))}px`
      menu.style.top = `${Math.max(margin, Math.min(anchor.y - bounds.top - dialog.clientTop, dialog.clientHeight - menu.offsetHeight - margin))}px`
    }

    place()
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    const resize = new ResizeObserver(place)
    resize.observe(dialog)
    resize.observe(menu)
    return () => resize.disconnect()
  }, [anchor, submenu])

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' || event.key === 'Tab' || (event.key === 'ArrowLeft' && submenu)) {
      event.preventDefault()
      event.stopPropagation()
      if (submenu && event.key !== 'Tab') setSubmenu(undefined)
      else close()
      return
    }

    if (!submenu && event.key === 'ArrowRight' && event.target instanceof HTMLButtonElement && event.target.hasAttribute('aria-haspopup')) {
      event.preventDefault()
      event.stopPropagation()
      event.target.click()
      return
    }

    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' || index === -1 ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }

  function item(action: BoardAction, label: string, icon?: ReactNode, disabled = false) {
    return <button type="button" key={action} tabIndex={-1} role="menuitem" disabled={disabled}
      className={action === 'delete' ? 'danger' : undefined} onClick={() => run(action)}>{icon}{t(label)}</button>
  }

  function section(name: Submenu, label: string, icon: ReactNode) {
    return <button type="button" tabIndex={-1} role="menuitem" aria-haspopup="menu" aria-expanded={false} disabled={locked}
      onClick={() => setSubmenu(name)}>{icon}{t(label)}<ChevronRight className="board-context-menu-next" size={14} /></button>
  }

  return <div ref={panel} className="board-context-menu popover" role="menu"
    aria-label={t(submenu === 'layers' ? (image ? '图片层级' : '层级') : submenu === 'style' ? '图形与连线样式' : menuName)}
    onKeyDown={keyboard} onContextMenu={event => event.preventDefault()}>
    {submenu ? <>
      <button type="button" tabIndex={-1} role="menuitem" onClick={() => setSubmenu(undefined)}><ArrowLeft size={15} />{t('返回')}</button>
      <div role="separator" />
      {(submenu === 'layers' ? boardLayers : styles).map(({ value, label }) => item(value, label))}
    </> : <>
      {!image && kind !== 'pen' && item('edit-label', '编辑文字', <Pencil size={15} />, locked)}
      {item('copy', '复制', <Copy size={15} />)}
      {item('duplicate', '创建副本', <CopyPlus size={15} />)}
      {image && item('replace', '替换图片', <ImageUp size={15} />, locked)}
      {image && item('download', '保存原图', <Download size={15} />, !downloadable)}
      <div role="separator" />
      {isBoardBox(shape) && <>
        {item('rotate-left', '向左旋转 90°', <RotateCcw size={15} />, locked)}
        {item('rotate-right', '向右旋转 90°', <RotateCw size={15} />, locked)}
      </>}
      {!!styles.length && section('style', '图形与连线样式', <SlidersHorizontal size={15} />)}
      {section('layers', '层级', <Layers size={15} />)}
      {item('toggle-lock', locked ? '解锁' : '锁定', locked ? <Unlock size={15} /> : <Lock size={15} />)}
      <div role="separator" />
      {item('delete', image ? '删除图片' : '删除选中元素', <Trash2 size={15} />, locked)}
    </>}
  </div>
}
