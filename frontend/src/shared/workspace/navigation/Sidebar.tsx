import { useDialogMotion } from '../../ui/useDialogMotion'
import { useCompactLayout } from '../../ui/useCompactLayout'
import { isMobile } from '../../../platform/runtime'
import { useTranslation } from '../../i18n'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, ArrowUpDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Copy, Plus, Puzzle, Search, Settings, Trash2, MoreHorizontal, X } from 'lucide-react'
import { titleOf, type Page } from '../../data/model'
import { canPlace, type Placement } from './page-tree'
import type { OpenPage } from './tabs'
import { Modal, PageGlyph } from '../../ui/primitives'

type PageMenu = { page?: Page; x: number; y: number; origin: HTMLElement }
type TreeDrag = { id: string; pointer: number; startX: number; startY: number; x: number; y: number; active: boolean }

export function Sidebar({ switcher, pages, homeId, current, navigate, mobileOpen, closeMobile, desktopOpen = true, search, create, move,
  trash, duplicate, place, showArchive, showTrash, showSettings, showExtensions }: {
  switcher: ReactNode; pages: Page[]; homeId: string; current: string; navigate: OpenPage
  mobileOpen: boolean; closeMobile: () => void; desktopOpen?: boolean; search: () => void; create: (parentId: string | null) => void
  move: (id: string) => void; trash: (id: string) => void; duplicate: (page: Page) => void
  place: (id: string, target: Placement) => void; showArchive: () => void; showTrash: () => void; showSettings: () => void
  showExtensions: () => void
}) {
  const t = useTranslation()
  const compact = useCompactLayout()
  const mobileDialog = useRef<HTMLDialogElement>(null)
  const drawerMotion = useDialogMotion(mobileDialog, 'drawer', closeMobile, { enabled: compact && mobileOpen })
  const backdropPress = useRef<{ x: number; y: number } | undefined>(undefined)
  function outsideDrawer(event: { target: EventTarget; currentTarget: HTMLDialogElement; clientX: number; clientY: number }) {
    if (event.target !== event.currentTarget) return false
    const bounds = event.currentTarget.getBoundingClientRect()
    return event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom
  }
  useLayoutEffect(() => {
    const dialog = mobileDialog.current
    if (compact && mobileOpen) {
      dialog?.showModal()
      dialog?.focus({ preventScroll: true })
    }
    else dialog?.close()
    return () => dialog?.close()
  }, [compact, mobileOpen])
  const [expandedBranches, setExpandedBranches] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<PageMenu>()
  const [drop, setDrop] = useState<{ id: string | null; position: 'before' | 'after' | 'inside' }>()
  const dragging = useRef<TreeDrag | undefined>(undefined)
  const suppressClick = useRef(false)
  const scrollFrame = useRef(0)
  const navigation = useRef<HTMLElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const tree = new Map<string | null, Page[]>()
  for (const page of pages) {
    if (page.row) continue
    const siblings = tree.get(page.parentId) ?? []
    siblings.push(page)
    tree.set(page.parentId, siblings)
  }
  const favorites = pages.filter(page => page.favorite)
  const roots = tree.get(null) ?? []
  const hasBranches = roots.some(page => tree.has(page.id))
  const hasExpandedBranches = roots.some(page => tree.has(page.id) && expandedBranches.has(page.id))
  const treeAction = hasExpandedBranches ? t('收起全部子页面') : t('展开全部子页面')

  useEffect(() => { if (compact && !mobileOpen) setMenu(undefined) }, [compact, mobileOpen])
  useEffect(() => () => cancelAnimationFrame(scrollFrame.current), [])

  useLayoutEffect(() => {
    const element = menuRef.current
    // 手机操作交给独立模态面板，不能定位到窄抽屉外或穿透到底层页面。
    if (!menu || !element || compact) return
    const viewport = window.visualViewport
    const point = menu
    function position() {
      if (!element) return
      const style = getComputedStyle(document.documentElement)
      const safe = (edge: string) => Math.max(0, parseFloat(style.getPropertyValue('--motion-safe-' + edge)) || 0)
      const left = (viewport?.offsetLeft ?? 0) + safe('left') + 6
      const top = (viewport?.offsetTop ?? 0) + safe('top') + 6
      const right = (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth) - safe('right') - 6
      const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight) - safe('bottom') - 6
      element.style.maxWidth = `${Math.max(0, right - left)}px`
      element.style.maxHeight = `${Math.max(0, bottom - top)}px`
      element.style.left = `${Math.max(left, Math.min(point.x, right - element.offsetWidth))}px`
      element.style.top = `${Math.max(top, Math.min(point.y, bottom - element.offsetHeight))}px`
    }
    position()
    element.querySelector('button')?.focus({ preventScroll: true })
    const observer = new ResizeObserver(position)
    observer.observe(element)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
    function outside(event: Event) {
      if (event.target instanceof Node && !element?.contains(event.target)) setMenu(undefined)
    }
    function resize() { setMenu(undefined) }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('scroll', outside, true)
    window.addEventListener('resize', resize)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('scroll', outside, true)
      window.removeEventListener('resize', resize)
      observer.disconnect()
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
    }
  }, [menu, compact])

  function dragTarget(gesture: TreeDrag) {
    const row = document.elementFromPoint(gesture.x, gesture.y)?.closest<HTMLElement>('[data-tree-id], [data-tree-root]')
    if (!row || !navigation.current?.contains(row)) return
    const page = pages.find(item => item.id === row.dataset.treeId)
    if (gesture.id === page?.id) return
    const bounds = row.getBoundingClientRect()
    const offset = (gesture.y - bounds.top) / bounds.height
    const position = !page ? 'inside' : offset < .27 ? 'before' : offset > .73 ? 'after' : 'inside'
    const placement = !page || position === 'inside' ? { parentId: page?.id ?? null }
      : { parentId: page.parentId, siblingId: page.id, after: position === 'after' }
    return canPlace(gesture.id, placement, pages, homeId) ? { id: page?.id ?? null, position, placement } as const : undefined
  }

  function indicateDrop(gesture: TreeDrag) {
    const target = dragTarget(gesture)
    setDrop(previous => previous?.id === target?.id && previous?.position === target?.position ? previous : target)
  }

  function scrollDuringDrag() {
    const gesture = dragging.current
    const element = navigation.current
    if (!gesture?.active || !element) return
    const bounds = element.getBoundingClientRect()
    if (gesture.x >= bounds.left && gesture.x < bounds.right && gesture.y >= bounds.top && gesture.y < bounds.bottom) {
      const distance = gesture.y - bounds.top < 24 ? -8 : bounds.bottom - gesture.y < 24 ? 8 : 0
      if (distance) { element.scrollTop += distance; indicateDrop(gesture) }
    }
    scrollFrame.current = requestAnimationFrame(scrollDuringDrag)
  }

  function movePointer(event: PointerEvent<HTMLButtonElement>) {
    const gesture = dragging.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    gesture.x = event.clientX
    gesture.y = event.clientY
    if (!gesture.active) {
      if (Math.hypot(gesture.x - gesture.startX, gesture.y - gesture.startY) < 6) return
      gesture.active = true
      setMenu(undefined)
      scrollFrame.current = requestAnimationFrame(scrollDuringDrag)
    }
    indicateDrop(gesture)
  }

  function finishDrop(event: PointerEvent<HTMLButtonElement>, cancelled = false) {
    const gesture = dragging.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    dragging.current = undefined
    cancelAnimationFrame(scrollFrame.current)
    setDrop(undefined)
    if (!gesture.active) return
    suppressClick.current = true
    if (cancelled) return
    const target = dragTarget({ ...gesture, x: event.clientX, y: event.clientY })
    if (!target) return
    const destination = target.id
    if (destination && target.position === 'inside') setExpandedBranches(previous => new Set(previous).add(destination))
    place(gesture.id, target.placement)
  }

  function pageRow(page: Page, depth: number, nested: boolean) {
    const children = tree.get(page.id)
    const expanded = expandedBranches.has(page.id)
    return <div key={page.id}>
      <div className={`nav-row ${current === page.id ? 'nav-current' : ''}`} style={{ '--depth': depth } as CSSProperties}
        data-tree-id={nested ? page.id : undefined} data-drop={nested && drop?.id === page.id ? drop.position : undefined}
        onContextMenu={event => { event.preventDefault(); setMenu({ page, x: event.clientX, y: event.clientY, origin: event.target instanceof Element ? event.target.closest('button') ?? event.currentTarget : event.currentTarget }) }}>
        {(isMobile || compact) && <button type="button" className="nav-mobile-menu" aria-label={t('页面操作：{0}', titleOf(page))}
          onClick={event => {
            const box = event.currentTarget.getBoundingClientRect()
            setMenu({ page, x: box.left, y: box.bottom, origin: event.currentTarget })
          }}><MoreHorizontal size={17} /></button>}
        {nested && children?.length ? <button className="nav-chevron" title={expanded ? t('收起子页面') : t('展开子页面')} aria-expanded={expanded} onClick={() => {
          setExpandedBranches(previous => {
            const next = new Set(previous)
            if (next.has(page.id)) next.delete(page.id)
            else next.add(page.id)
            return next
          })
        }}><ChevronRight size={13} /></button> : <span className="nav-chevron" />}
        <button className="nav-page" aria-current={current === page.id ? 'page' : undefined}
          onPointerDown={event => {
            suppressClick.current = false
            if (!nested || event.button !== 0 || event.pointerType === 'touch' || event.metaKey || event.ctrlKey) return
            dragging.current = { id: page.id, pointer: event.pointerId, active: false,
              startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY }
            event.currentTarget.setPointerCapture(event.pointerId)
          }} onPointerMove={movePointer} onPointerUp={finishDrop}
          onPointerCancel={event => finishDrop(event, true)} onLostPointerCapture={event => finishDrop(event, true)}
          onKeyDown={event => {
            if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
            event.preventDefault()
            const bounds = event.currentTarget.getBoundingClientRect()
            setMenu({ page, x: bounds.left, y: bounds.bottom, origin: event.currentTarget })
          }}
          onClick={event => {
            if (suppressClick.current && event.detail > 0) { suppressClick.current = false; return }
            if (compact) drawerMotion.dismissThen(() => navigate(page.id, event))
            else navigate(page.id, event)
          }}>
          <PageGlyph icon={page.icon} /><span>{titleOf(page)}</span>
        </button>
        {nested && <button className="nav-add" title={t('在 {0} 添加子页面', titleOf(page))} onClick={() => create(page.id)}><Plus size={14} /></button>}
      </div>
      {nested && expanded && !!children?.length && <div className="nav-children">{children.map(child => pageRow(child, depth + 1, true))}</div>}
    </div>
  }

  function fromMenu(action: () => void) { setMenu(undefined); action() }

  const menuContent = menu && <div className={compact ? 'sidebar-page-actions' : 'tree-context-menu popover popover-enter'} role="menu" aria-label={t('目录树操作')} ref={menuRef} onContextMenu={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key === 'Escape' || (event.key === 'Tab' && !compact)) {
        if (event.key === 'Escape') event.preventDefault()
        event.stopPropagation(); setMenu(undefined); menu.origin.focus()
        return
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      const offset = event.key === 'ArrowDown' ? 1 : -1
      buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + offset + buttons.length) % buttons.length]?.focus()
    }}>
    <button role="menuitem" onClick={() => fromMenu(() => create(menu.page?.id ?? null))}><Plus size={15} />{menu.page ? t('新建子页面') : t('新建页面')}</button>
    {menu.page && <button role="menuitem" onClick={() => fromMenu(() => navigate(menu.page!.id, { newTab: true, foreground: true }))}><Plus size={15} />{t('在新标签打开')}</button>}
    {menu.page && <button role="menuitem" onClick={() => fromMenu(() => duplicate(menu.page!))}><Copy size={15} />{t('创建副本')}</button>}
    {menu.page && menu.page.id !== homeId && <>
      <button role="menuitem" onClick={() => fromMenu(() => move(menu.page!.id))}><ArrowRight size={15} />{t('移动到…')}</button>
      <button role="menuitem" className="danger" onClick={() => fromMenu(() => trash(menu.page!.id))}><Trash2 size={15} />{t('移入回收站')}</button>
    </>}
  </div>

  const sidebar = <aside id="workspace-sidebar" className={`sidebar ${mobileOpen ? 'mobile-open' : ''}`} aria-label={t('工作区侧栏')} aria-hidden={!compact && !desktopOpen || undefined} inert={drawerMotion.closing || (!compact && !desktopOpen)}>
      {compact && <header className="mobile-navigation-heading"><h2>{t('页面')}</h2>
        <button type="button" className="icon-button" aria-label={t('关闭侧栏')} onClick={drawerMotion.requestDismiss}><X size={20} /></button>
      </header>}
      {switcher}
      <button className="sidebar-search" onClick={search}><Search size={16} /><span>{t('搜索页面')}</span><kbd>{/mac/i.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd></button>
      <nav className="navigation" ref={navigation}>
        {favorites.length > 0 && <div className="nav-section">
          <div className="nav-label"><span>{t('收藏')}</span></div>
          {favorites.map(page => pageRow(page, 0, false))}
        </div>}
        <div className="nav-section">
          <div className="nav-label" data-tree-root data-drop={drop?.id === null ? drop.position : undefined}
            onContextMenu={event => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, origin: event.currentTarget }) }}>
            <span>{t('页面')}</span>
            <div className="nav-label-actions">
              <button type="button" className="icon-button" title={treeAction} aria-label={treeAction} aria-controls="workspace-page-tree"
                disabled={!hasBranches} onClick={() => setExpandedBranches(hasExpandedBranches
                  ? new Set() : new Set([...tree.keys()].filter((id): id is string => id !== null)))}>
                {hasExpandedBranches ? <ChevronsDownUp size={15} /> : <ChevronsUpDown size={15} />}
              </button>
              <button type="button" className="icon-button" title={t('新建页面')} onClick={() => create(null)}><Plus size={15} /></button>
            </div>
          </div>
          <div id="workspace-page-tree">{roots.map(page => pageRow(page, 0, true))}</div>
        </div>
      </nav>
      <div className="sidebar-footer" role="group" aria-label={t('侧栏工具')}>
        <button type="button" className="icon-button" title={t('导入与导出')} aria-label={t('导入与导出')} onClick={showArchive}><ArrowUpDown size={16} />{compact && <span>{t('导入与导出')}</span>}</button>
        <button type="button" className="icon-button" title={t('回收站')} aria-label={t('回收站')} onClick={showTrash}><Trash2 size={16} />{compact && <span>{t('回收站')}</span>}</button>
        <button type="button" className="icon-button" title={t('设置')} aria-label={t('设置')} onClick={showSettings}><Settings size={17} />{compact && <span>{t('设置')}</span>}</button>
        <button type="button" className="icon-button" title={t('扩展')} aria-label={t('扩展')} onClick={showExtensions}><Puzzle size={17} />{compact && <span>{t('扩展')}</span>}</button>
      </div>
    </aside>
  return <>
    {compact ? <dialog ref={mobileDialog} className="mobile-navigation" tabIndex={-1} aria-label={t('工作区侧栏')}
      data-motion="drawer" data-closing={drawerMotion.closing || undefined} onAnimationEnd={drawerMotion.onAnimationEnd}
      onCancel={event => { event.preventDefault(); drawerMotion.requestDismiss() }}
      onPointerDown={event => { backdropPress.current = outsideDrawer(event) ? { x: event.clientX, y: event.clientY } : undefined }}
      onPointerCancel={() => { backdropPress.current = undefined }}
      onClick={event => {
        // 遮罩点按才关闭，抽屉内开始的拖动不能误触关闭。
        const start = backdropPress.current
        backdropPress.current = undefined
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 8 && outsideDrawer(event)) drawerMotion.requestDismiss()
      }}>{sidebar}</dialog> : sidebar}
    {menu && (compact ? <Modal presentation="sheet" title={menu.page ? titleOf(menu.page) : t('页面')} close={() => setMenu(undefined)} className="sidebar-actions-dialog">
      {menuContent}
    </Modal> : createPortal(menuContent, document.body))}
  </>
}
