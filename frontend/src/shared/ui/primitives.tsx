import { useAssetUrl } from '../editor/media/asset-url'
import { useTranslation } from '../i18n'
import { useLayoutEffect, useRef, type KeyboardEventHandler, type ReactNode, type RefObject } from 'react'
import { useDialogMotion } from './useDialogMotion'
import { isCompactLayout, useCompactLayout } from './useCompactLayout'
import { isMobile } from '../../platform/runtime'
import { X } from 'lucide-react'
import { icons, isEmojiIcon, isImageIcon, isPageIcon, type PageIcon } from './icons'

function ImageGlyph({ icon, size }: { icon: string; size: number }) {
  const [, type, id] = icon.split(':')
  const src = useAssetUrl(id, 'image/' + type)
  return src ? <img src={src} width={size} height={size} style={{ objectFit: 'contain', borderRadius: '20%' }} alt="" />
    : <PageGlyph icon="file" size={size} />
}

export function PageGlyph({ icon, size = 16 }: { icon: PageIcon; size?: number }) {
  if (!isPageIcon(icon)) icon = 'file'
  if (isImageIcon(icon)) return <ImageGlyph icon={icon} size={size} />
  if (isEmojiIcon(icon)) return <span aria-hidden="true" style={{ fontSize: size, lineHeight: 1 }}>{icon.slice(6)}</span>
  const [Icon] = icons[icon]
  return <Icon size={size} aria-hidden="true" />
}

export function Modal({ title, close, children, wide = false, initialFocus, className = '', showClose = true, presentation, fitContent = false, dismissDisabled = false, onKeyDown }: {
  title: string; close: () => void; children: ReactNode | ((dismiss: () => void) => ReactNode); wide?: boolean; initialFocus?: RefObject<HTMLElement | null>; className?: string
  showClose?: boolean; presentation?: 'page' | 'sheet'; fitContent?: boolean; dismissDisabled?: boolean; onKeyDown?: KeyboardEventHandler<HTMLDialogElement>
}) {
  const t = useTranslation()
  const compact = useCompactLayout()
  const dialog = useRef<HTMLDialogElement>(null)
  const content = useRef<HTMLElement>(null)
  const motionKind = compact || isMobile ? (presentation ?? (wide ? 'page' : 'sheet')) : 'dialog'
  const { closing, dismiss, requestDismiss, onAnimationEnd } = useDialogMotion(dialog, motionKind, close, { blocked: dismissDisabled })
  const backdropPress = useRef<{ x: number; y: number } | undefined>(undefined)
  function outside(event: { target: EventTarget; currentTarget: HTMLDialogElement; clientX: number; clientY: number }) {
    if (event.target !== event.currentTarget) return false
    const bounds = event.currentTarget.getBoundingClientRect()
    return event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom
  }
  useLayoutEffect(() => {
    const element = dialog.current
    // showModal 会自行聚焦首个表单控件；先指定容器，防止手机自动弹出键盘或选择器。
    content.current?.setAttribute('autofocus', '')
    element?.showModal()
    const target = isCompactLayout() || isMobile ? content.current : initialFocus?.current ?? content.current
    target?.focus({ preventScroll: true })
    return () => element?.close()
    // 旋转或分屏只更新样式，不关闭重开原生 dialog，保留嵌套层级与输入焦点。
  }, [initialFocus])
  return <dialog ref={dialog} className={`modal ${wide ? 'modal-wide' : ''} ${className} ${fitContent && (compact || isMobile) ? 'content-sheet' : ''}`} data-presentation={presentation ?? (wide ? 'page' : 'sheet')} aria-label={title}
    data-motion={motionKind} data-closing={closing || undefined}
    onAnimationEnd={onAnimationEnd} onKeyDown={onKeyDown} onKeyDownCapture={event => {
    // 嵌套面板的 Escape 由最内层处理，不能先关闭外层设置窗口。
    if (event.target instanceof Element && event.target.closest('dialog') !== event.currentTarget) return
    // WebKit 搜索框可能在 dialog 收到取消事件之前消费 Escape。
    if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
      event.preventDefault()
      event.stopPropagation()
      requestDismiss()
    }
  }} onCancel={event => {
    event.stopPropagation()
    event.preventDefault()
    requestDismiss()
  }} onPointerDown={event => { backdropPress.current = outside(event) ? { x: event.clientX, y: event.clientY } : undefined }}
  onPointerCancel={() => { backdropPress.current = undefined }} onClick={event => {
    // 只响应在遮罩开始并结束的点按，避免滚动、拖选文字或点安全区域时误关闭。
    const start = backdropPress.current
    backdropPress.current = undefined
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 8 && outside(event)) requestDismiss()
  }}>
    <section className="modal-content" ref={content} tabIndex={-1} inert={closing}>
      <header className="modal-heading"><h2>{title}</h2>{showClose && <button className="icon-button" title={t('关闭')} onClick={requestDismiss} disabled={dismissDisabled || closing}><X size={18} /></button>}</header>
      {typeof children === 'function' ? children(dismiss) : children}
    </section>
  </dialog>
}
