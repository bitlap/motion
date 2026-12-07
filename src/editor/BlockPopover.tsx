import { useLayoutEffect, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

export function BlockPopover({ anchor, atCaret, animated, focusFirst, panel, children }: {
  anchor: HTMLElement
  atCaret?: boolean
  animated?: boolean
  focusFirst?: boolean
  panel: RefObject<HTMLDivElement | null>
  children: ReactNode
}) {
  useLayoutEffect(() => {
    const popover = panel.current
    if (!popover) return
    const scroller = anchor.closest('.workspace-body')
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
      const top = Math.max(margin, bounds?.top ?? 0)
      const bottom = Math.min(window.innerHeight - margin, bounds?.bottom ?? window.innerHeight)
      popover.style.visibility = source.bottom < top || source.top > bottom ? 'hidden' : ''
      const below = bottom - source.bottom - gap
      const above = source.top - top - gap
      const height = Math.min(260, popover.scrollHeight + 2)
      const opensAbove = below < height && above > below
      const maxHeight = Math.max(0, Math.min(260, opensAbove ? above : below))

      popover.style.maxHeight = `${maxHeight}px`
      popover.style.top = `${opensAbove ? source.top - gap - popover.offsetHeight : source.bottom + gap}px`
      popover.style.left = `${Math.max(margin, Math.min(source.left, window.innerWidth - margin - popover.offsetWidth))}px`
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
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
    }
  }, [anchor, atCaret, panel, children])

  useLayoutEffect(() => {
    if (focusFirst) panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [focusFirst, panel])

  return createPortal(<div ref={panel} className={`block-popover popover ${animated ? 'popover-enter' : ''}`}>{children}</div>, anchor.ownerDocument.body)
}
