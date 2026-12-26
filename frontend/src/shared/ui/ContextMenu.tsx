import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export type MenuAnchor = { x: number; y: number; origin: HTMLElement }

export function ContextMenu({ anchor, label, close, inline = false, className = '', children }: {
  anchor: MenuAnchor; label: string; close: () => void; inline?: boolean; className?: string; children: ReactNode
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  const dismiss = useRef(close)
  dismiss.current = close
  useLayoutEffect(() => {
    const element = menuRef.current
    if (!element || inline) return
    const viewport = window.visualViewport
    const point = anchor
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
    element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    const observer = new ResizeObserver(position)
    observer.observe(element)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
    function outside(event: Event) {
      if (event.target instanceof Node && !element?.contains(event.target)) dismiss.current()
    }
    function resize() { dismiss.current() }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('scroll', outside, true)
    window.addEventListener('resize', resize)
    window.addEventListener('blur', resize)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('scroll', outside, true)
      window.removeEventListener('resize', resize)
      window.removeEventListener('blur', resize)
      observer.disconnect()
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
    }
  }, [anchor, inline])

  const content = <div className={inline ? className : 'tree-context-menu popover popover-enter ' + className}
    role="menu" aria-label={label} ref={menuRef} onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}
    onKeyDown={event => {
      if (event.key === 'Escape' || (event.key === 'Tab' && !inline)) {
        if (event.key === 'Escape') event.preventDefault()
        event.stopPropagation(); close(); anchor.origin.focus({ preventScroll: true })
        return
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
      if (!buttons.length) return
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      const offset = event.key === 'ArrowDown' ? 1 : -1
      buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + offset + buttons.length) % buttons.length]?.focus()
    }}>
    {children}
  </div>
  return inline ? content : createPortal(content, document.body)
}
