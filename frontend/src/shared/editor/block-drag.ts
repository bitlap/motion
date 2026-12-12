import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import type { BlockSide } from './block-layout'

type Drop = { id: string; side: BlockSide }
type Gesture = { id: string; pointer: number; startX: number; startY: number; x: number; y: number; active: boolean }

export function useBlockDrag(editor: RefObject<HTMLDivElement | null>, move: (from: string, target: Drop) => void, start: () => void) {
  const gesture = useRef<Gesture | null>(null)
  const suppressed = useRef(false)
  const frame = useRef(0)
  const [dragging, setDragging] = useState<string>()
  const [target, setTarget] = useState<Drop>()

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  function resolve(drag: Gesture): Drop | undefined {
    const under = document.elementFromPoint(drag.x, drag.y)
    const row = under?.closest<HTMLElement>('[data-editor-block]')
    if (!row || !editor.current?.contains(row)) return
    const id = row.dataset.editorBlock
    if (!id || id === drag.id) return
    const bounds = row.getBoundingClientRect()
    const edge = Math.min(34, Math.max(15, bounds.width * .11))
    const betweenY = drag.y > bounds.top + 5 && drag.y < bounds.bottom - 5
    const hasWidth = editor.current.clientWidth >= 440
    if (hasWidth && betweenY && drag.x < bounds.left + edge) return { id, side: 'left' }
    if (hasWidth && betweenY && drag.x > bounds.right - edge) return { id, side: 'right' }
    return { id, side: drag.y < bounds.top + bounds.height / 2 ? 'before' : 'after' }
  }

  function showTarget(drag: Gesture) {
    const current = resolve(drag)
    setTarget(previous => previous?.id === current?.id && previous?.side === current?.side ? previous : current)
  }

  function scrollWhileDragging() {
    const drag = gesture.current
    if (!drag?.active) return
    const scroll = editor.current?.closest<HTMLElement>('.workspace-body')
    if (scroll) {
      const bounds = scroll.getBoundingClientRect()
      if (drag.y >= bounds.top && drag.y <= bounds.bottom) {
        const step = drag.y - bounds.top < 34 ? -12 : bounds.bottom - drag.y < 34 ? 12 : 0
        if (step) { scroll.scrollTop += step; showTarget(drag) }
      }
    }
    frame.current = requestAnimationFrame(scrollWhileDragging)
  }

  function finish(event: PointerEvent, canceled = false) {
    const drag = gesture.current
    if (!drag || drag.pointer !== event.pointerId) return
    gesture.current = null
    cancelAnimationFrame(frame.current)
    setDragging(undefined)
    setTarget(undefined)
    if (!drag.active) return
    suppressed.current = true
    if (canceled) return
    const drop = resolve({ ...drag, x: event.clientX, y: event.clientY })
    if (drop) move(drag.id, drop)
  }

  return {
    dragging, target,
    keyboardOrClick() {
      if (!suppressed.current) return true
      suppressed.current = false
      return false
    },
    handlers: (id: string) => ({
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (event.button !== 0) return
        suppressed.current = false
        gesture.current = { id, pointer: event.pointerId, startX: event.clientX, startY: event.clientY,
          x: event.clientX, y: event.clientY, active: false }
        event.currentTarget.setPointerCapture(event.pointerId)
      },
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        const drag = gesture.current
        if (!drag || drag.pointer !== event.pointerId) return
        drag.x = event.clientX
        drag.y = event.clientY
        if (!drag.active) {
          if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 6) return
          drag.active = true
          setDragging(drag.id)
          start()
          frame.current = requestAnimationFrame(scrollWhileDragging)
        }
        showTarget(drag)
      },
      onPointerUp: finish,
      onPointerCancel: (event: PointerEvent) => finish(event, true),
      onLostPointerCapture: (event: PointerEvent) => finish(event, true),
    }),
  }
}
