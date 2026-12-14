import { useEffect, useRef, useState, type AnimationEvent, type RefObject } from 'react'
import { useAndroidBack } from '../../platform/mobile/back'

export type DialogMotion = 'sheet' | 'drawer' | 'dialog' | 'page'
const exitDuration: Record<DialogMotion, number> = { sheet: 220, drawer: 220, dialog: 140, page: 140 }

// 模态层在退场结束前保持打开，统一清理回调、焦点约束及快速取消入场。
export function useDialogMotion(element: RefObject<HTMLDialogElement | null>, kind: DialogMotion,
  close: () => void, { blocked = false, enabled = true }: { blocked?: boolean; enabled?: boolean } = {}) {
  useAndroidBack(element, enabled)
  const [closing, setClosing] = useState(false)
  const pending = useRef(false)
  const completed = useRef(false)
  const afterClose = useRef<(() => void) | undefined>(undefined)
  const latest = useRef({ close, blocked, enabled })
  latest.current = { close, blocked, enabled }

  function finish() {
    if (completed.current) return
    completed.current = true
    pending.current = false
    const after = afterClose.current
    afterClose.current = undefined
    latest.current.close()
    setClosing(false)
    after?.()
  }
  function start(after?: () => void) {
    if (pending.current) return
    if (!latest.current.enabled || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      latest.current.close()
      after?.()
      return
    }
    const node = element.current
    if (node) {
      const style = getComputedStyle(node)
      node.style.setProperty('--motion-exit-transform', style.transform)
      node.style.setProperty('--motion-exit-opacity', style.opacity)
      node.style.setProperty('--motion-exit-backdrop-opacity', getComputedStyle(node, '::backdrop').opacity)
    }
    completed.current = false
    pending.current = true
    afterClose.current = after
    setClosing(true)
  }
  useEffect(() => {
    if (!enabled) {
      pending.current = false
      completed.current = true
      afterClose.current = undefined
      setClosing(false)
    }
  }, [enabled])
  useEffect(() => {
    if (!closing || !enabled) return
    // 后台切换或 WebKit 取消动画时也能完成；卸载清理定时器，防止重复执行操作。
    const timer = window.setTimeout(finish, exitDuration[kind] + 50)
    return () => window.clearTimeout(timer)
  }, [closing, enabled, kind])

  return {
    closing,
    dismiss: () => start(),
    dismissThen: (after: () => void) => { if (!latest.current.blocked) start(after) },
    requestDismiss: () => { if (!latest.current.blocked) start() },
    onAnimationEnd: (event: AnimationEvent<HTMLDialogElement>) => {
      if (event.target === event.currentTarget && event.animationName === `motion-${kind}-out`) finish()
    },
  }
}
