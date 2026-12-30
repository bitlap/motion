import { installMobileViewport } from './platform/mobile/viewport'
import { isAndroid, isMacDesktop, isDesktop, isNative, isMobile } from './platform/runtime'
import { invoke } from '@tauri-apps/api/core'
import { createRoot } from 'react-dom/client'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { applyLanguage, getLocale, subscribeLanguage } from './shared/i18n'
import { applyTheme, loadPreferences } from './shared/ui/preferences'

document.documentElement.dataset.platform = isAndroid ? 'android' : isMobile ? 'ios' : isDesktop ? 'desktop' : 'web'
installMobileViewport()
applyTheme(loadPreferences().theme)
const windowLabel = isDesktop ? getCurrentWebviewWindow().label : undefined
const isCalendar = isMacDesktop && windowLabel === 'motion-calendar'
const isClipboard = isMacDesktop && windowLabel === 'motion-clipboard'
applyLanguage()
if (isMacDesktop && !isCalendar && !isClipboard) {
  const updateMenu = () => { void invoke('set_macos_language', { locale: getLocale() }).catch(console.error) }
  updateMenu()
  const unsubscribe = subscribeLanguage(updateMenu)
  import.meta.hot?.dispose(unsubscribe)
}
if (isDesktop) document.addEventListener('contextmenu', event => {
  if (!(event.target instanceof Element) || !event.target.closest('a[href], input, textarea, [contenteditable="true"]')) {
    event.preventDefault()
  }
})
// 菜单栏日历和剪贴板各自加载，浮窗不需要文档编辑器、表格或同步模块。
const root = createRoot(document.getElementById('root')!)
if (isCalendar) {
  void import('./platform/desktop/CalendarWindow').then(({ CalendarWindow }) => root.render(<CalendarWindow />))
} else if (isClipboard) {
  void import('./platform/desktop/ClipboardWindow').then(({ ClipboardCards }) => root.render(<ClipboardCards />))
} else if (!isNative && document.querySelector('meta[name="motion-hosted"]')) {
  void import('./platform/web/WebGate').then(({ WebGate }) => root.render(<WebGate />))
} else {
  void import('./windows').then(({ App, About }) => root.render(
    windowLabel === 'motion-about' ? <About /> : <App />,
  ))
}

if (import.meta.env.PROD && !isNative && !document.querySelector('meta[name="motion-hosted"]') && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(new URL('sw.js', document.baseURI)).catch(error => {
    console.warn('Motion offline cache could not start', error)
  })
}
