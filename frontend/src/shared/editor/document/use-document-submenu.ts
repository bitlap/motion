import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'

export function useDocumentSubmenu<Branch extends string = 'export' | 'appearance'>(id: string, compact: boolean, side: 'left' | 'right' = 'left') {
  const [active, setActive] = useState<Branch>()
  const main = useRef<HTMLDivElement>(null)
  const flyout = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const focusNext = useRef<'child' | 'parent' | null>(null)
  const hoverTimer = useRef<number | undefined>(undefined)

  const cancelHover = useCallback(() => window.clearTimeout(hoverTimer.current), [])
  useEffect(() => cancelHover, [cancelHover])

  function close(restoreFocus = false) {
    cancelHover()
    focusNext.current = restoreFocus || flyout.current?.contains(document.activeElement) ? 'parent' : null
    setActive(undefined)
  }

  function onPointerLeave(event: PointerEvent) {
    if (compact || event.pointerType === 'touch') return
    cancelHover()
    // Allow diagonal travel from the trigger to the detached panel.
    hoverTimer.current = window.setTimeout(() => close(), 240)
  }

  function focusChild() {
    const selected = flyout.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]')
    const button = selected ?? flyout.current?.querySelector('button')
    button?.focus({ preventScroll: true })
    selected?.scrollIntoView({ block: 'nearest' })
  }

  function open(branch: Branch, button: HTMLButtonElement, enter: boolean) {
    cancelHover()
    trigger.current = button
    if (enter && active === branch) {
      focusChild()
      return
    }
    focusNext.current = enter ? 'child' : null
    setActive(branch)
  }

  useLayoutEffect(() => {
    const enter = active && focusNext.current === 'child'
    if (!active && focusNext.current === 'parent') trigger.current?.focus({ preventScroll: true })
    focusNext.current = null
    if (!active) return
    if (compact) {
      if (enter) focusChild()
      return
    }
    const parent = main.current?.closest<HTMLElement>('.popover') ?? main.current
    const child = flyout.current
    const button = trigger.current
    if (!parent || !child || !button) return
    const viewport = window.visualViewport
    function position() {
      if (!parent || !child || !button) return
      const bounds = parent.getBoundingClientRect()
      const row = button.getBoundingClientRect()
      const margin = 8
      const style = getComputedStyle(document.documentElement)
      const safe = (edge: string) => Math.max(0, parseFloat(style.getPropertyValue('--motion-safe-' + edge)) || 0)
      const leftEdge = (viewport?.offsetLeft ?? 0) + safe('left') + margin
      const topEdge = (viewport?.offsetTop ?? 0) + safe('top') + margin
      const rightEdge = (viewport?.offsetLeft ?? 0) + (viewport?.width ?? window.innerWidth) - safe('right') - margin
      const bottomEdge = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - safe('bottom') - margin
      if (row.bottom <= Math.max(bounds.top, topEdge) || row.top >= Math.min(bounds.bottom, bottomEdge)) {
        setActive(undefined)
        return
      }
      // 键盘与视口平移都可能改变可用区域，不能只按布局视口定位二级菜单。
      child.style.maxWidth = Math.max(0, rightEdge - leftEdge) + 'px'
      child.style.maxHeight = Math.max(0, bottomEdge - topEdge) + 'px'
      const gap = 4
      const width = child.offsetWidth
      const fitsRight = bounds.right + gap + width <= rightEdge
      const toLeft = (side === 'left' || !fitsRight) && bounds.left >= leftEdge + width + gap
      const left = toLeft ? bounds.left - width - gap : bounds.right + gap
      child.style.left = Math.max(leftEdge, Math.min(left, rightEdge - width)) + 'px'
      child.style.top = Math.max(topEdge, Math.min(row.top - 5, bottomEdge - child.offsetHeight)) + 'px'
    }
    position()
    if (enter) focusChild()
    const observer = new ResizeObserver(position)
    observer.observe(parent)
    observer.observe(child)
    // 文档滚动时，块菜单会在下一帧跟随锚点移动，二级菜单也要跟上。
    let frame = 0
    function follow(event: Event) {
      if (event.target === child || frame) return
      frame = requestAnimationFrame(() => { frame = 0; position() })
    }
    window.addEventListener('scroll', follow, true)
    parent.addEventListener('animationend', position)
    window.addEventListener('resize', position)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', follow, true)
      parent.removeEventListener('animationend', position)
      window.removeEventListener('resize', position)
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
    }
  }, [active, compact, side])

  function triggerProps(branch: Branch) {
    return {
      id: `${id}-${branch}-trigger`,
      'aria-expanded': active === branch,
      'aria-haspopup': 'dialog' as const,
      'aria-controls': active === branch ? `${id}-${branch}` : undefined,
      onPointerEnter: (event: PointerEvent<HTMLButtonElement>) => {
        if (compact || event.pointerType === 'touch') return
        cancelHover()
        const button = event.currentTarget
        if (active && branch !== active) {
          // A diagonal move into the current panel can briefly cross its neighbour.
          hoverTimer.current = window.setTimeout(() => open(branch, button, false), 140)
        } else {
          open(branch, button, false)
        }
      },
      onPointerLeave,
      onClick: (event: MouseEvent<HTMLButtonElement>) => open(branch, event.currentTarget, true),
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key === 'ArrowRight' || (!compact && event.key === 'ArrowLeft')) {
          event.preventDefault()
          open(branch, event.currentTarget, true)
        }
      },
    }
  }

  function onKeyDownCapture(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    const target = event.target
    if (target instanceof HTMLButtonElement && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      const group = target.closest('.page-menu')
      const buttons = Array.from(group?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []).filter(button => button.getClientRects().length)
      if (buttons.includes(target)) {
        event.preventDefault()
        const step = event.key === 'ArrowUp' ? -1 : 1
        buttons[(buttons.indexOf(target) + step + buttons.length) % buttons.length].focus()
      }
      return
    }
    if (!active) return
    const back = event.key === 'ArrowLeft' && target instanceof HTMLElement && flyout.current?.contains(target) && !target.matches('input')
    if (event.key === 'Escape' || back) {
      event.preventDefault()
      event.stopPropagation()
      close(true)
    }
  }

  return { active, main, flyout, triggerProps, close, cancelHover, onPointerLeave, onKeyDownCapture }
}
