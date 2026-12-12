import { memo, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { sheetSizeLimits, type SheetAxis } from './sheet-dimensions'
import { useTranslation } from '../i18n'

export type SheetResizeAxis = SheetAxis
export type SheetResizeSession = {
  size: number
  preview: (pixels: number) => void
  finish: (pixels: number | null) => void
}

interface Props {
  axis: SheetAxis
  index: number
  label?: string
  size?: number | null
  tabIndex?: 0 | -1
  onStart: (axis: SheetAxis, index: number) => SheetResizeSession | undefined
  onReset: (axis: SheetAxis, index: number) => void
}

type Drag = {
  session: SheetResizeSession
  handle: HTMLSpanElement
  pointer: number
  start: number
  value: number
}

export const SheetResizeHandle = memo(function SheetResizeHandle({ axis, index, label, size, tabIndex = -1, onStart, onReset }: Props) {
  const t = useTranslation()
  const drag = useRef<Drag | undefined>(undefined)
  const [measuredSize, setMeasuredSize] = useState<number>()
  const [previewSize, setPreviewSize] = useState<number>()
  const column = axis === 'column'
  const { min, max } = sheetSizeLimits[axis]
  const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)))
  const title = column ? t('调整 {0} 列宽度', label ?? index + 1) : t('调整第 {0} 行高度', label ?? index + 1)
  const displayed = previewSize ?? size ?? measuredSize

  function finish(pixels: number | null) {
    const gesture = drag.current
    if (!gesture) return
    drag.current = undefined
    if (gesture.handle.hasPointerCapture(gesture.pointer)) gesture.handle.releasePointerCapture(gesture.pointer)
    gesture.session.finish(pixels)
    setPreviewSize(undefined)
  }

  useEffect(() => () => {
    const gesture = drag.current
    drag.current = undefined
    gesture?.session.finish(null)
  }, [])

  function start(event: PointerEvent<HTMLSpanElement>) {
    event.stopPropagation()
    if (event.button !== 0 || !event.isPrimary || drag.current) return
    event.preventDefault()
    const handle = event.currentTarget
    handle.focus({ preventScroll: true })
    const session = onStart(axis, index)
    if (!session) return
    handle.setPointerCapture(event.pointerId)
    const initial = Math.round(session.size)
    drag.current = { handle, session, pointer: event.pointerId, start: column ? event.clientX : event.clientY, value: initial }
    setPreviewSize(initial)
  }

  function pointerSize(event: PointerEvent<HTMLSpanElement>, gesture: Drag) {
    const distance = (column ? event.clientX : event.clientY) - gesture.start
    return distance === 0 ? Math.round(gesture.session.size) : clamp(gesture.session.size + distance)
  }

  function move(event: PointerEvent<HTMLSpanElement>) {
    const gesture = drag.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    event.stopPropagation()
    const value = pointerSize(event, gesture)
    if (value === gesture.value) return
    gesture.value = value
    gesture.session.preview(value)
    setPreviewSize(value)
  }

  function end(event: PointerEvent<HTMLSpanElement>) {
    const gesture = drag.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    event.stopPropagation()
    const value = pointerSize(event, gesture)
    finish(value === Math.round(gesture.session.size) ? null : value)
  }

  function cancel(event: PointerEvent<HTMLSpanElement>) {
    event.stopPropagation()
    if (drag.current?.pointer === event.pointerId) finish(null)
  }

  function keyboard(event: KeyboardEvent<HTMLSpanElement>) {
    if (drag.current && event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      finish(null)
      return
    }
    if (drag.current || event.ctrlKey || event.metaKey || event.altKey) return
    const backward = column ? 'ArrowLeft' : 'ArrowUp'
    const forward = column ? 'ArrowRight' : 'ArrowDown'
    if (event.key !== backward && event.key !== forward && event.key !== 'Home') return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Home') {
      setMeasuredSize(undefined)
      onReset(axis, index)
      return
    }
    const session = onStart(axis, index)
    if (!session) return
    const step = event.shiftKey ? 10 : 1
    const next = clamp(session.size + (event.key === forward ? step : -step))
    session.finish(next === Math.round(session.size) ? null : next)
  }

  return <span role="separator" className="sheet-resize-handle" data-axis={axis} data-index={index}
    data-resizing={previewSize !== undefined || undefined} tabIndex={tabIndex} aria-label={title}
    title={t('{0}，双击恢复自动尺寸', title)} aria-orientation={column ? 'vertical' : 'horizontal'}
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={displayed == null ? undefined : clamp(displayed)}
    aria-valuetext={displayed == null ? t('自动尺寸') : t('{0} 像素', Math.round(displayed))}
    onFocus={event => {
      const box = event.currentTarget.closest('th')?.getBoundingClientRect()
      if (box) setMeasuredSize(Math.round(column ? box.width : box.height))
    }}
    onBlur={() => { finish(null); setMeasuredSize(undefined) }}
    onPointerDown={start} onPointerMove={move} onPointerUp={end}
    onPointerCancel={cancel} onLostPointerCapture={cancel} onKeyDown={keyboard}
    onClick={event => event.stopPropagation()}
    onDoubleClick={event => { event.preventDefault(); event.stopPropagation(); setMeasuredSize(undefined); onReset(axis, index) }} />
})
