import { useEffect, useRef, useState, type ComponentProps, type MouseEventHandler, type PointerEvent, type RefObject } from 'react'
import type { BlockSide } from './block-layout'

export type BlockDragHandlers = Pick<ComponentProps<'button'>,
  'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onLostPointerCapture' | 'onClick'>

type Drop = { id: string; side: BlockSide; indicator?: string }
type DragPreview = { element: HTMLDivElement; width: number; height: number }
type SectionDrag = { members: Set<string>; split: boolean; label: string; ends: Map<string, string> }
type Gesture = {
  id: string; pointer: number; source: HTMLButtonElement
  startX: number; startY: number; x: number; y: number; active: boolean; preview?: DragPreview; section?: SectionDrag
}

function createPreview(source: HTMLButtonElement, section?: SectionDrag): DragPreview | undefined {
  const row = source.closest<HTMLElement>('[data-editor-block]')
  if (!row) return
  const copy = row.cloneNode(true) as HTMLElement
  copy.removeAttribute('id')
  copy.removeAttribute('data-editor-block')
  copy.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'))
  copy.querySelectorAll<HTMLImageElement>('img').forEach(image => { image.loading = 'eager' })

  const element = document.createElement('div')
  element.className = 'block-drag-preview'
  element.inert = true
  element.setAttribute('aria-hidden', 'true')
  element.style.fontFamily = getComputedStyle(row).fontFamily
  const imageWidth = row.querySelector<HTMLElement>('.document-image-stage')?.clientWidth
  element.style.width = `${Math.min(260, (imageWidth || row.clientWidth) + 18)}px`
  element.append(copy)
  if (section) {
    const count = document.createElement('small')
    count.className = 'block-drag-section-count'
    count.textContent = section.label
    element.append(count)
  }
  document.body.append(element)
  return { element, width: element.offsetWidth, height: element.offsetHeight }
}

function positionPreview({ preview, x, y }: Gesture) {
  if (!preview) return
  const left = Math.max(8, Math.min(x + 12, window.innerWidth - preview.width - 8))
  const top = Math.max(8, Math.min(y + 12, window.innerHeight - preview.height - 8))
  preview.element.style.transform = `translate3d(${left}px, ${top}px, 0)`
}

export function useBlockDrag(editor: RefObject<HTMLDivElement | null>, move: (from: string, target: Drop) => void, start: (id: string) => SectionDrag | undefined) {
  const gesture = useRef<Gesture | null>(null)
  const suppressedClick = useRef<HTMLButtonElement | null>(null)
  const frame = useRef(0)
  const [dragging, setDragging] = useState<string>()
  const [target, setTarget] = useState<Drop>()

  useEffect(() => () => {
    cancelAnimationFrame(frame.current)
    gesture.current?.preview?.element.remove()
  }, [])

  function resolve(drag: Gesture): Drop | undefined {
    const under = document.elementFromPoint(drag.x, drag.y)
    const row = under?.closest<HTMLElement>('[data-editor-block]:not([data-editor-draft])')
    if (!row || !editor.current?.contains(row)) return
    const id = row.dataset.editorBlock
    if (!id || id === drag.id || drag.section?.members.has(id)) return
    if (drag.section?.split && row.closest('.editor-column')) return
    const bounds = row.getBoundingClientRect()
    const edge = Math.min(34, Math.max(15, bounds.width * .11))
    const betweenY = drag.y > bounds.top + 5 && drag.y < bounds.bottom - 5
    const hasWidth = !drag.section && !row.dataset.folded && editor.current.clientWidth >= 440
    if (hasWidth && betweenY && drag.x < bounds.left + edge) return { id, side: 'left' }
    if (hasWidth && betweenY && drag.x > bounds.right - edge) return { id, side: 'right' }
    const side = drag.y < bounds.top + bounds.height / 2 ? 'before' : 'after'
    return { id, side, indicator: side === 'after' ? drag.section?.ends.get(id) : undefined }
  }

  function showTarget(drag: Gesture) {
    const current = resolve(drag)
    setTarget(previous => previous?.id === current?.id && previous?.side === current?.side && previous?.indicator === current?.indicator ? previous : current)
  }

  function scrollWhileDragging() {
    const drag = gesture.current
    if (!drag?.active) return
    if (!drag.source.isConnected) {
      clearGesture(drag)
      return
    }
    positionPreview(drag)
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

  function clearGesture(drag: Gesture) {
    gesture.current = null
    cancelAnimationFrame(frame.current)
    drag.preview?.element.remove()
    setDragging(undefined)
    setTarget(undefined)
  }

  function finish(event: PointerEvent<HTMLButtonElement>, canceled = false) {
    const drag = gesture.current
    if (!drag || drag.pointer !== event.pointerId) return
    clearGesture(drag)
    if (!drag.active) return
    suppressedClick.current = event.currentTarget
    if (canceled) return
    const drop = resolve({ ...drag, x: event.clientX, y: event.clientY })
    if (drop) move(drag.id, drop)
  }

  return {
    dragging, target,
    handlers: (id: string, click: MouseEventHandler<HTMLButtonElement>): BlockDragHandlers => ({
      onPointerDown(event) {
        if (event.button !== 0 || !event.isPrimary) return
        if (gesture.current) clearGesture(gesture.current)
        suppressedClick.current = null
        gesture.current = { id, pointer: event.pointerId, source: event.currentTarget, startX: event.clientX, startY: event.clientY,
          x: event.clientX, y: event.clientY, active: false }
        event.currentTarget.setPointerCapture(event.pointerId)
      },
      onPointerMove(event) {
        const drag = gesture.current
        if (!drag || drag.pointer !== event.pointerId) return
        drag.x = event.clientX
        drag.y = event.clientY
        if (!drag.active) {
          if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 6) return
          drag.active = true
          drag.section = start(id)
          drag.preview = createPreview(drag.source, drag.section)
          positionPreview(drag)
          setDragging(drag.id)
          frame.current = requestAnimationFrame(scrollWhileDragging)
        }
        showTarget(drag)
      },
      onPointerUp: finish,
      onPointerCancel: event => finish(event, true),
      onLostPointerCapture: event => finish(event, true),
      onClick(event) {
        if (event.detail > 0 && suppressedClick.current === event.currentTarget) {
          suppressedClick.current = null
          return
        }
        click(event)
      },
    }),
  }
}
