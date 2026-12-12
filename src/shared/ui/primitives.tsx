import { useTranslation } from '../i18n'
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { useCompactLayout } from './useCompactLayout'
import { X } from 'lucide-react'
import { icons, isPageIcon, type PageIcon } from './icons'

export function PageGlyph({ icon, size = 16 }: { icon: PageIcon; size?: number }) {
  const [Icon] = icons[isPageIcon(icon) ? icon : 'file']
  return <Icon size={size} aria-hidden="true" />
}

export function Modal({ title, close, children, wide = false, initialFocus, className = '', showClose = true, presentation }: {
  title: string; close: () => void; children: ReactNode; wide?: boolean; initialFocus?: RefObject<HTMLElement | null>; className?: string
  showClose?: boolean; presentation?: 'page' | 'sheet'
}) {
  const t = useTranslation()
  const compact = useCompactLayout()
  const dialog = useRef<HTMLDialogElement>(null)
  const content = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current
    // showModal 会自行聚焦首个表单控件；先指定容器，防止手机自动弹出键盘或选择器。
    content.current?.setAttribute('autofocus', '')
    element?.showModal()
    const target = compact ? content.current : initialFocus?.current ?? content.current
    target?.focus({ preventScroll: true })
    return () => element?.close()
  }, [initialFocus, compact])
  return <dialog ref={dialog} className={`modal ${wide ? 'modal-wide' : ''} ${className}`} data-presentation={presentation ?? (wide ? 'page' : 'sheet')} aria-label={title} onKeyDownCapture={event => {
    // WebKit 搜索框可能在 dialog 收到取消事件之前消费 Escape。
    if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }} onCancel={event => {
    event.preventDefault()
    close()
  }} onClick={event => {
    if (event.target === event.currentTarget) close()
  }}>
    <section className="modal-content" ref={content} tabIndex={-1}>
      <header className="modal-heading"><h2>{title}</h2>{showClose && <button className="icon-button" title={t('关闭')} onClick={close}><X size={18} /></button>}</header>
      {children}
    </section>
  </dialog>
}
