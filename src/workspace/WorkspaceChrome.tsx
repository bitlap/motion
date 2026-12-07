import { useTranslation } from '../i18n'
import { useEffect, useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ChevronLeft, ChevronRight, PanelLeft, Plus, X } from 'lucide-react'
import { titleOf, type Page } from '../data/model'
import { tabPage, type PageTab } from './tabs'

const minWidth = 172
const maxWidth = 420
const hideBelow = 112
export const defaultSidebarWidth = 226

export function WindowTabs({ native, tabs, current, pages, home, activate, close, add,
  sidebarOpen, mobileOpen, toggleSidebar, toggleMobile, canGoBack, canGoForward, step }: {
  native: boolean; tabs: PageTab[]; current: string; pages: Map<string, Page>; home?: Page
  activate: (id: string) => void; close: (id: string) => void; add: () => void
  sidebarOpen: boolean; mobileOpen: boolean; toggleSidebar: () => void; toggleMobile: () => void
  canGoBack: boolean; canGoForward: boolean; step: (offset: -1 | 1) => void
}) {
  const t = useTranslation()
  const titlebar = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const focusSelected = useRef(false)
  const previousCount = useRef(tabs.length)
  useLayoutEffect(() => {
    const container = list.current
    const selected = container?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
    const newBackgroundTab = tabs.length > previousCount.current && tabs.at(-1)?.id !== current
    const shown = newBackgroundTab ? container?.lastElementChild : selected
    shown?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'instant' })
    if (focusSelected.current) selected?.focus({ preventScroll: true })
    focusSelected.current = false
    previousCount.current = tabs.length
  }, [current, tabs.length])

  useEffect(() => {
    const element = titlebar.current
    if (!native || !element) return
    let frame = 0
    let request = 0
    let disposed = false
    const align = () => {
      if (disposed || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const currentRequest = ++request
        void invoke<number | null>('macos_close_button_center').then(center => {
          if (currentRequest !== request) return
          element.toggleAttribute('data-traffic-lights-hidden', center === null)
          if (center !== null && center > 0 && center < element.clientHeight) {
            element.style.setProperty('--macos-close-button-center', `${center}px`)
          } else {
            element.style.removeProperty('--macos-close-button-center')
          }
        }).catch(() => undefined)
      })
    }
    align()
    // The native resize event also fires after the fullscreen animation finishes.
    const resizeSubscription = getCurrentWindow().onResized(align).catch(() => undefined)
    window.addEventListener('resize', align)
    window.addEventListener('focus', align)
    return () => {
      disposed = true
      request++
      cancelAnimationFrame(frame)
      void resizeSubscription.then(unlisten => unlisten?.())
      window.removeEventListener('resize', align)
      window.removeEventListener('focus', align)
    }
  }, [native])

  return <div ref={titlebar} className={`window-titlebar${native ? ' native-titlebar' : ''}`}>
    <div className="window-controls" data-tauri-drag-region={native || undefined}>
      {native && <div className="traffic-light-space" aria-hidden="true" data-tauri-drag-region />}
      <SidebarToggle className="show-desktop" open={sidebarOpen} toggle={toggleSidebar} />
      <SidebarToggle className="show-mobile" open={mobileOpen} toggle={toggleMobile} />
    </div>
    <div className="window-strip" data-tauri-drag-region={native || undefined}>
      <div className="history-buttons" role="group" aria-label={t('页面导航历史')}>
        <button type="button" className="icon-button" title={t('后退')} disabled={!canGoBack} onClick={() => step(-1)}><ChevronLeft size={17} /></button>
        <button type="button" className="icon-button" title={t('前进')} disabled={!canGoForward} onClick={() => step(1)}><ChevronRight size={17} /></button>
      </div>
      <div className="window-tabs" role="tablist" aria-label={t('页面标签')} ref={list}>
        {tabs.map((tab, index) => {
          const selected = tab.id === current
          const pageId = tabPage(tab)
          const page = pageId === null ? home : pages.get(pageId)
          const title = pageId && !page ? t('页面不可用') : titleOf(page)
          return <div className={`window-tab ${selected ? 'active' : ''}`} key={tab.id} role="presentation">
            <button type="button" id={`tab-${tab.id}`} className="window-tab-label" role="tab" aria-selected={selected} aria-controls="active-page"
              title={title} tabIndex={selected ? 0 : -1} onClick={() => activate(tab.id)}
              onKeyDown={event => {
                const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
                if (event.key === 'Delete' && tabs.length > 1) {
                  event.preventDefault()
                  focusSelected.current = true
                  close(tab.id)
                } else if (direction && tabs.length > 1) {
                  event.preventDefault()
                  focusSelected.current = true
                  activate(tabs[(index + direction + tabs.length) % tabs.length].id)
                }
              }}><span>{title}</span></button>
            {tabs.length > 1 && <button type="button" className="window-tab-close" title={t('关闭标签：{0}', title)} tabIndex={selected ? 0 : -1}
              onClick={() => {
                if (selected) focusSelected.current = true
                close(tab.id)
              }}><X size={13} /></button>}
          </div>
        })}
      </div>
      <button type="button" className="icon-button window-tab-add" title={t('新建标签')} onClick={add}><Plus size={17} /></button>
      <div className="titlebar-drag-space" aria-hidden="true" data-tauri-drag-region={native || undefined} />
    </div>
  </div>
}

function SidebarToggle({ className, open, toggle }: { className: string; open: boolean; toggle: () => void }) {
  const t = useTranslation()
  const label = open ? t('收起侧栏') : t('展开侧栏')
  return <button type="button" className={`icon-button window-sidebar-toggle ${className}`} title={label} aria-label={label}
    aria-controls="workspace-sidebar" aria-expanded={open} onClick={toggle}><PanelLeft size={17} /></button>
}

export function SidebarResize({ workspace, expanded, width, change, toggle }: {
  workspace: RefObject<HTMLDivElement | null>; expanded: boolean; width: number
  change: (width: number | null) => void; toggle: () => void
}) {
  const t = useTranslation()
  const drag = useRef<{ pointer: number; x: number; initial: number; width: number }>(undefined)
  const limit = () => Math.min(maxWidth, (workspace.current?.clientWidth ?? 1000) - 360)
  const clear = () => {
    drag.current = undefined
    workspace.current?.style.removeProperty('--sidebar-preview')
    workspace.current?.removeAttribute('data-sidebar-resizing')
    workspace.current?.removeAttribute('data-sidebar-drag-hidden')
  }
  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    const initial = expanded ? Math.min(width, limit()) : 0
    drag.current = { pointer: event.pointerId, x: event.clientX, initial, width: initial }
    workspace.current?.setAttribute('data-sidebar-resizing', '')
  }
  function resize(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    gesture.width = Math.max(0, Math.min(limit(), gesture.initial + event.clientX - gesture.x))
    workspace.current?.style.setProperty('--sidebar-preview', `${gesture.width}px`)
    workspace.current?.toggleAttribute('data-sidebar-drag-hidden', gesture.width < hideBelow)
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    resize(event)
    if (Math.abs(event.clientX - gesture.x) >= 4) change(gesture.width < hideBelow ? null : Math.max(minWidth, gesture.width))
    clear()
  }

  return <div className="sidebar-resizer" role="separator" aria-label={t('调整侧栏宽度')} title={expanded ? t('拖动调整或收起侧栏') : t('向右拖动展开侧栏')}
    aria-orientation="vertical" aria-controls="workspace-sidebar" aria-valuemin={0} aria-valuemax={maxWidth} aria-valuenow={expanded ? width : 0}
    tabIndex={0} onPointerDown={start} onPointerMove={resize} onPointerUp={finish} onPointerCancel={clear} onLostPointerCapture={clear}
    onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'Enter'].includes(event.key)) return
      event.preventDefault()
      if (event.key === 'Enter') toggle()
      if (event.key === 'Home') change(null)
      if (event.key === 'ArrowLeft' && expanded) change(width <= minWidth ? null : Math.max(minWidth, width - 16))
      if (event.key === 'ArrowRight') change(expanded ? Math.min(limit(), width + 16) : Math.min(limit(), width))
    }} />
}
