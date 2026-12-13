import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  BetweenHorizontalEnd, BetweenHorizontalStart, BetweenVerticalEnd, BetweenVerticalStart,
  Columns2, Rows2, Trash2, type LucideIcon,
} from 'lucide-react'
import { useTranslation } from '../i18n'
import './sheet-cell-menu.css'

export type SheetMenuAction = 'row-above' | 'row-below' | 'column-left' | 'column-right'
  | 'append-row' | 'append-column' | 'delete-rows' | 'delete-columns'

interface SheetCellMenuProps {
  point: { x: number; y: number }
  rowCount: number
  columnCount: number
  canDeleteRows: boolean
  canDeleteColumns: boolean
  showAppendRow?: boolean
  showAppendColumn?: boolean
  onAction: (action: SheetMenuAction) => void
  onClose: (restoreFocus: boolean) => void
}

export function SheetCellMenu({
  point, rowCount, columnCount, canDeleteRows, canDeleteColumns,
  showAppendRow, showAppendColumn, onAction, onClose,
}: SheetCellMenuProps) {
  const t = useTranslation()
  const panel = useRef<HTMLDivElement>(null)
  const { x, y } = point

  useLayoutEffect(() => {
    const menu = panel.current
    if (!menu) return
    const viewport = window.visualViewport
    function place() {
      if (!menu) return
      const margin = 6
      const left = (viewport?.offsetLeft ?? 0) + margin
      const top = (viewport?.offsetTop ?? 0) + margin
      const width = (viewport?.width ?? document.documentElement.clientWidth) - 2 * margin
      const height = (viewport?.height ?? document.documentElement.clientHeight) - 2 * margin
      menu.style.maxWidth = `${Math.max(0, width)}px`
      menu.style.maxHeight = `${Math.max(0, height)}px`
      menu.style.left = `${Math.max(left, Math.min(x, left + width - menu.offsetWidth))}px`
      menu.style.top = `${Math.max(top, Math.min(y, top + height - menu.offsetHeight))}px`
    }
    place()
    menu.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
    const resize = new ResizeObserver(place)
    resize.observe(menu)
    window.addEventListener('resize', place)
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', place)
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
    }
  }, [x, y])

  useEffect(() => {
    function dismissOutside(event: Event) {
      if (!panel.current?.contains(event.target as Node)) onClose(false)
    }
    document.addEventListener('pointerdown', dismissOutside, true)
    document.addEventListener('scroll', dismissOutside, true)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true)
      document.removeEventListener('scroll', dismissOutside, true)
    }
  }, [onClose])

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation()
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      onClose(true)
      return
    }
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    let next: number
    switch (event.key) {
      case 'Home': next = 0; break
      case 'End': next = buttons.length - 1; break
      case 'ArrowDown': next = (current + 1) % buttons.length; break
      case 'ArrowUp': next = (current - 1 + buttons.length) % buttons.length; break
      default: return
    }
    event.preventDefault()
    buttons[next]?.focus()
  }

  function item(action: SheetMenuAction, label: string, Icon: LucideIcon, enabled = true) {
    return <button type="button" role="menuitem" tabIndex={-1} disabled={!enabled}
      className={action.startsWith('delete-') ? 'danger' : undefined} onClick={() => onAction(action)}>
      <Icon size={15} aria-hidden="true" />{label}
    </button>
  }

  return createPortal(<div ref={panel} className="sheet-cell-menu popover" role="menu" aria-label={t('单元格操作')}
    onKeyDown={keyboard} onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}>
    {item('row-above', rowCount > 1 ? t('在上方插入 {0} 行', rowCount) : t('在上方插入行'), BetweenHorizontalStart)}
    {item('row-below', rowCount > 1 ? t('在下方插入 {0} 行', rowCount) : t('在下方插入行'), BetweenHorizontalEnd)}
    {showAppendRow && item('append-row', t('在表尾添加行'), Rows2)}
    <div role="separator" />
    {item('column-left', columnCount > 1 ? t('在左侧插入 {0} 列', columnCount) : t('在左侧插入列'), BetweenVerticalStart)}
    {item('column-right', columnCount > 1 ? t('在右侧插入 {0} 列', columnCount) : t('在右侧插入列'), BetweenVerticalEnd)}
    {showAppendColumn && item('append-column', t('在末尾添加列'), Columns2)}
    <div role="separator" />
    {item('delete-rows', rowCount > 1 ? t('删除选中的 {0} 行', rowCount) : t('删除选中行'), Trash2, canDeleteRows)}
    {item('delete-columns', columnCount > 1 ? t('删除选中的 {0} 列', columnCount) : t('删除选中列'), Trash2, canDeleteColumns)}
  </div>, document.body)
}
