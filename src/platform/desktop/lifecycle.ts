import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { WorkspaceLifecycle } from '../lifecycle'

// 桌面窗口关闭与 macOS 菜单事件通过回调接入共享工作区。
export function watchDesktopLifecycle({ settle, onCloseError, onSettings, onReady, onMenuError }: WorkspaceLifecycle) {
  const isMacDesktop = /mac/i.test(navigator.platform)
  const currentWindow = getCurrentWindow()
  if (isMacDesktop) {
    let live = true
    let preparing = false
    const subscriptions = [
      currentWindow.listen('motion-save-before-close', async () => {
        if (preparing) return
        preparing = true
        const saved = await settle().then(() => true, () => false)
        if (!live) return
        onCloseError(!saved)
        await invoke('complete_macos_close', { saved }).catch(() => { if (live) onCloseError(true) })
        preparing = false
      }),
      currentWindow.listen('motion-open-settings', () => { if (live) onSettings() }),
    ]
    void Promise.all(subscriptions).then(async () => {
      if (!live) return
      const openSettings = await invoke<boolean>('macos_window_ready')
      if (!live) return
      if (openSettings) onSettings()
      onReady()
    }).catch(() => { if (live) onMenuError() })
    return () => {
      live = false
      for (const subscription of subscriptions) void subscription.then(release => release(), () => undefined)
    }
  }

  let closing = false
  const unlisten = currentWindow.onCloseRequested(async event => {
    if (closing) { event.preventDefault(); return }
    closing = true
    try {
      await settle()
    } catch {
      event.preventDefault()
      onCloseError(true)
      closing = false
    }
  })
  void unlisten.catch(() => undefined)
  return () => { void unlisten.then(release => release(), () => undefined) }
}
