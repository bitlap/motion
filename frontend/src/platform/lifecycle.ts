import { isDesktop, isMobile } from './runtime'
import { watchDesktopLifecycle } from './desktop/lifecycle'
import { finishBackgroundSave, listenLifecycle } from './mobile/bridge'

export type WorkspaceLifecycle = {
  hasUnsavedChanges: () => boolean
  flush: () => Promise<void>
  settle: () => Promise<void>
  onCloseError: (failed: boolean) => void
  onSettings: () => void
  onReady: () => void
  onMenuError: () => void
}

// 系统生命周期与业务会话解耦，平台层不依赖共享界面的状态和数据类型。
export function watchWorkspaceLifecycle(options: WorkspaceLifecycle): () => void {
  if (isDesktop) return watchDesktopLifecycle(options)
  const { hasUnsavedChanges, flush, onCloseError } = options
  const unload = (event: BeforeUnloadEvent) => {
    if (!hasUnsavedChanges()) return
    event.preventDefault()
    event.returnValue = ''
  }
  const flushHidden = () => {
    if (document.visibilityState === 'hidden') void flush().catch(() => undefined)
  }
  if (!isMobile) window.addEventListener('beforeunload', unload)
  document.addEventListener('visibilitychange', flushHidden)
  const lifecycle = listenLifecycle(active => {
    if (!active) void flush().catch(() => onCloseError(true))
      .finally(() => { void finishBackgroundSave().catch(() => undefined) })
  })
  const pageHide = () => { void flush().catch(() => onCloseError(true)) }
  window.addEventListener('pagehide', pageHide)
  return () => {
    window.removeEventListener('beforeunload', unload)
    document.removeEventListener('visibilitychange', flushHidden)
    window.removeEventListener('pagehide', pageHide)
    void lifecycle.then(release => release(), () => undefined)
  }
}
