import { useEffect, type RefObject } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'

// 仅在 macOS 桌面窗口中对齐系统交通灯；共享标签栏只负责页面导航。
export function useMacTitlebar(titlebar: RefObject<HTMLDivElement | null>, native: boolean) {
  useEffect(() => {
    const element = titlebar.current
    if (!native || !element) return
    let frame = 0
    let request = 0
    let disposed = false
    const align = () => {
      if (disposed || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const currentRequest = ++request
        void invoke<number | null>('macos_close_button_center').then(center => {
          if (currentRequest !== request) return
          element.toggleAttribute('data-traffic-lights-hidden', center === null)
          if (center !== null && center > 0 && center < element.clientHeight) {
            element.style.setProperty('--macos-close-button-center', `${center}px`)
          } else {
            element.style.removeProperty('--macos-close-button-center')
          }
        }).catch(() => undefined)
      })
    }
    align()
    // The native resize event also fires after the fullscreen animation finishes.
    const resizeSubscription = getCurrentWindow().onResized(align).catch(() => undefined)
    window.addEventListener('resize', align)
    window.addEventListener('focus', align)
    return () => {
      disposed = true
      request++
      cancelAnimationFrame(frame)
      void resizeSubscription.then(unlisten => unlisten?.())
      window.removeEventListener('resize', align)
      window.removeEventListener('focus', align)
    }
  }, [native, titlebar])
}
