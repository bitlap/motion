import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'

type Branch = 'export' | 'appearance'

export function useDocumentSubmenu(id: string, compact: boolean) {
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

  function open(branch: Branch, button: HTMLButtonElement, enter: boolean) {
    cancelHover()
    trigger.current = button
    if (enter && active === branch) {
      flyout.current?.querySelector('button')?.focus()
      return
    }
    focusNext.current = enter ? 'child' : null
    setActive(branch)
  }

  useLayoutEffect(() => {
    if (active && focusNext.current === 'child') flyout.current?.querySelector('button')?.focus({ preventScroll: true })
    if (!active && focusNext.current === 'parent') trigger.current?.focus({ preventScroll: true })
    focusNext.current = null
    if (!active || compact) return
    const parent = main.current
    const child = flyout.current
    const button = trigger.current
    if (!parent || !child || !button) return
    function position() {
      if (!parent || !child || !button) return
      const bounds = parent.getBoundingClientRect()
      const row = button.getBoundingClientRect()
      if (row.bottom <= bounds.top || row.top >= bounds.bottom) {
        setActive(undefined)
        return
      }
      const margin = 8
      const gap = 4
      const width = child.offsetWidth
      const left = bounds.left >= width + gap + margin ? bounds.left - width - gap : bounds.right + gap
      child.style.left = Math.max(margin, Math.min(left, window.innerWidth - width - margin)) + 'px'
      child.style.top = Math.max(margin, Math.min(row.top - 5, window.innerHeight - child.offsetHeight - margin)) + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(parent)
    observer.observe(child)
    parent.addEventListener('scroll', position)
    parent.addEventListener('animationend', position)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      parent.removeEventListener('scroll', position)
      parent.removeEventListener('animationend', position)
      window.removeEventListener('resize', position)
    }
  }, [active, compact])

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
