import { invoke } from '@tauri-apps/api/core'
import { isIOS } from '../runtime'

export function installMobileViewport() {
  if (!isIOS || !window.visualViewport) return
  const viewport = window.visualViewport
  let requestingInsets = false
  const update = () => {
    if (!requestingInsets) {
      requestingInsets = true
      // WKWebView 的 CSS env 在部分系统版本为零，使用 UIKit 实际安全区域。
      void invoke<Record<'top' | 'right' | 'bottom' | 'left', number>>('plugin:motion-mobile|safe_area')
        .then(insets => {
          for (const [edge, value] of Object.entries(insets)) {
            document.documentElement.style.setProperty(`--motion-safe-${edge}`, `${value}px`)
          }
        }).catch(error => console.warn('Motion safe area could not load', error))
        .finally(() => { requestingInsets = false })
    }
    document.documentElement.style.setProperty('--motion-viewport-height', `${viewport.height}px`)
    document.documentElement.dataset.keyboard = window.innerHeight - viewport.height > 150 ? 'open' : 'closed'
  }
  viewport.addEventListener('resize', update)
  viewport.addEventListener('scroll', update)
  update()
}
