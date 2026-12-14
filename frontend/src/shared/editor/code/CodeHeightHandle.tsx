import { useRef, type PointerEvent } from 'react'
import { codeBlockHeight } from '../../data/model'
import { useTranslation } from '../../i18n'

const { min, max } = codeBlockHeight
const clamp = (height: number) => Math.round(Math.min(max, Math.max(min, height)))

export function CodeHeightHandle({ height, measure, preview, commit }: {
  height?: number
  measure: () => number
  preview: (value: number | undefined) => void
  commit: (value: number | undefined) => void
}) {
  const t = useTranslation()
  const drag = useRef<{ pointer: number; y: number; height: number }>(undefined)
  const label = t('调整代码块高度')

  function finish(event: PointerEvent<HTMLDivElement>, canceled = false) {
    const start = drag.current
    if (!start || start.pointer !== event.pointerId) return
    drag.current = undefined
    preview(undefined)
    const delta = event.clientY - start.y
    if (!canceled && Math.abs(delta) >= 2) commit(clamp(start.height + delta))
  }

  return <div className="code-height-handle" role="separator" tabIndex={0} aria-orientation="horizontal"
    aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={height ?? min}
    aria-valuetext={height === undefined ? t('自动高度') : undefined}
    title={t('{0}，双击恢复自动尺寸', label)}
    onPointerDown={event => {
      if (event.button !== 0 || drag.current) return
      drag.current = { pointer: event.pointerId, y: event.clientY, height: measure() }
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event => {
      const start = drag.current
      if (start?.pointer !== event.pointerId) return
      const delta = event.clientY - start.y
      preview(Math.abs(delta) >= 2 ? clamp(start.height + delta) : undefined)
    }}
    onPointerUp={finish}
    onPointerCancel={event => finish(event, true)}
    onLostPointerCapture={event => finish(event, true)}
    onDoubleClick={() => commit(undefined)}
    onKeyDown={event => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      const step = event.shiftKey ? 60 : 20
      if (event.key === 'Home') commit(undefined)
      else if (event.key === 'End') commit(max)
      else commit(clamp(measure() + (event.key === 'ArrowDown' ? step : -step)))
    }} />
}
