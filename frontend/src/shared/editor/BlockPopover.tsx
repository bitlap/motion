import { useLayoutEffect, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

export function BlockPopover({ anchor, atCaret, animated, focusFirst, panel, children, className = '' }: {
  anchor: HTMLElement
  atCaret?: boolean
  animated?: boolean
  focusFirst?: boolean
  panel: RefObject<HTMLDivElement | null>
  children: ReactNode
  className?: string
}) {
  useLayoutEffect(() => {
    const popover = panel.current
    if (!popover) return
    const scroller = anchor.closest('.workspace-body')
    const viewport = window.visualViewport
    let frame = 0

    function position() {
      if (!popover) return
      const margin = 8
      const gap = 5
      const field = anchor.getBoundingClientRect()
      const selection = atCaret ? anchor.ownerDocument.getSelection() : null
      const range = selection?.rangeCount && anchor.contains(selection.anchorNode) ? selection.getRangeAt(0) : undefined
      const caret = range?.getBoundingClientRect()
      const source = caret?.height ? caret : field
      const bounds = scroller?.getBoundingClientRect()
      // 软键盘只缩小可视视口时，也要把菜单限制在键盘上方。
      const viewportTop = viewport?.offsetTop ?? 0
      const viewportLeft = viewport?.offsetLeft ?? 0
      const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight)
      const viewportRight = viewportLeft + (viewport?.width ?? window.innerWidth)
      const top = Math.max(viewportTop + margin, bounds?.top ?? 0)
      const bottom = Math.min(viewportBottom - margin, bounds?.bottom ?? viewportBottom)
      popover.style.visibility = source.bottom < top || source.top > bottom ? 'hidden' : ''
      const below = bottom - source.bottom - gap
      const above = source.top - top - gap
      // 先恢复自然上限再测量，避免短视口收紧后，内部列表一直保持旧高度。
      popover.style.maxHeight = '260px'
      const height = Math.min(260, popover.scrollHeight + 2)
      const opensAbove = below < height && above > below
      const maxHeight = Math.max(0, Math.min(260, opensAbove ? above : below))

      popover.style.maxHeight = `${maxHeight}px`
      popover.style.top = `${opensAbove ? source.top - gap - popover.offsetHeight : source.bottom + gap}px`
      popover.style.left = `${Math.max(viewportLeft + margin, Math.min(source.left, viewportRight - margin - popover.offsetWidth))}px`
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; position() })
    }

    position()
    const resize = new ResizeObserver(schedule)
    resize.observe(anchor)
    resize.observe(popover)
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    viewport?.addEventListener('resize', schedule)
    viewport?.addEventListener('scroll', schedule)
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      viewport?.removeEventListener('resize', schedule)
      viewport?.removeEventListener('scroll', schedule)
    }
  }, [anchor, atCaret, panel, children])

  useLayoutEffect(() => {
    if (focusFirst) panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [focusFirst, panel])

  return createPortal(<div ref={panel} className={`block-popover popover ${animated ? 'popover-enter' : ''} ${className}`}>{children}</div>, anchor.ownerDocument.body)
}
