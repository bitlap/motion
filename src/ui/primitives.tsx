import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { X } from 'lucide-react'
import { icons, isPageIcon, type PageIcon } from './icons'

export function PageGlyph({ icon, size = 16 }: { icon: PageIcon; size?: number }) {
  const [Icon] = icons[isPageIcon(icon) ? icon : 'file']
  return <Icon size={size} aria-hidden="true" />
}

export function Modal({ title, close, children, wide = false, initialFocus, className = '' }: {
  title: string; close: () => void; children: ReactNode; wide?: boolean; initialFocus?: RefObject<HTMLElement | null>; className?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    initialFocus?.current?.focus()
    return () => element?.close()
  }, [initialFocus])
  return <dialog ref={dialog} className={`modal ${wide ? 'modal-wide' : ''} ${className}`} aria-label={title} onKeyDownCapture={event => {
    // WebKit's search field can consume Escape before the dialog receives its cancel event.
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
    <section className="modal-content">
      <header className="modal-heading"><h2>{title}</h2><button className="icon-button" title="关闭" onClick={close}><X size={18} /></button></header>
      {children}
    </section>
  </dialog>
}
