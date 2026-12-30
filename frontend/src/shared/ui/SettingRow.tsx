import { CircleHelp } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from '../i18n'

function SettingHint({ label, text }: { label: string; text: string }) {
  const t = useTranslation()
  const id = useId()
  const anchor = useRef<HTMLSpanElement>(null)
  const tip = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)

  useLayoutEffect(() => {
    if (!open || !anchor.current || !tip.current) return
    const element = anchor.current
    const bubble = tip.current
    const rect = element.getBoundingClientRect()
    const { width, height } = bubble.getBoundingClientRect()
    const above = rect.top >= height + 8 || rect.top > innerHeight - rect.bottom
    bubble.style.maxHeight = Math.max(0, (above ? rect.top : innerHeight - rect.bottom) - 8) + 'px'
    bubble.style.left = Math.max(8, Math.min(rect.left - 12, innerWidth - width - 8)) + 'px'
    bubble.style.top = (above ? Math.max(8, rect.top - height) : rect.bottom) + 'px'

    const hide = () => setOpen(false)
    const outside = (event: Event) => { if (!element.contains(event.target as Node)) hide() }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      hide()
    }
    // 先收起说明，避免 Escape 同时关闭外层设置窗口。
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    window.addEventListener('keydown', escape, options)
    document.addEventListener('pointerdown', outside, options)
    document.addEventListener('scroll', outside, options)
    window.addEventListener('resize', hide, options)
    return () => controller.abort()
  }, [open, text])

  return <span className="setting-hint" ref={anchor}
    onPointerEnter={event => { if (event.pointerType === 'mouse') setOpen(true) }}
    onPointerLeave={event => { if (event.pointerType === 'mouse') setOpen(false) }}>
    <button type="button" aria-label={t('{0}的说明', label)} aria-describedby={open ? id : undefined}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setOpen(true) }}
      onBlur={() => setOpen(false)} onClick={() => setOpen(value => !value)}>
      <CircleHelp size={14} aria-hidden="true" />
    </button>
    {open && <span ref={tip} className="setting-tip" id={id} role="tooltip"><span>{text}</span></span>}
  </span>
}

export function SettingRow({ label, htmlFor, hint, description, children }: {
  label: string; htmlFor?: string; hint?: string; description?: ReactNode; children: ReactNode
}) {
  return <div className="settings-row">
    <div className="settings-row-copy">
      <div className="settings-row-heading">
        {htmlFor ? <label className="settings-row-label" htmlFor={htmlFor}>{label}</label>
          : <div className="settings-row-label">{label}</div>}
        {hint && <SettingHint label={label} text={hint} />}
      </div>
      {description && <div className="settings-row-description">{description}</div>}
    </div>
    {children}
  </div>
}
