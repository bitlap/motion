import { installMobileViewport } from './platform/mobile/viewport'
import { isAndroid, isMacDesktop } from './platform/runtime'
import { invoke } from '@tauri-apps/api/core'
import { createRoot } from 'react-dom/client'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import App from './shared/workspace/App'
import { applyLanguage, getLocale, subscribeLanguage } from './shared/i18n'
import { About } from './platform/desktop/About'
import { CalendarWindow } from './platform/desktop/CalendarWindow'
import { applyTheme, loadPreferences } from './shared/ui/preferences'
import { isDesktop, isNative, isMobile } from './shared/data/storage'
import './platform/mobile/styles.css'
import './shared/ui/styles.css'
import './shared/ui/theme.css'

document.documentElement.dataset.platform = isAndroid ? 'android' : isMobile ? 'ios' : isDesktop ? 'desktop' : 'web'
installMobileViewport()
applyTheme(loadPreferences().theme)
const windowLabel = isDesktop ? getCurrentWebviewWindow().label : undefined
const isCalendar = isMacDesktop && windowLabel === 'motion-calendar'
applyLanguage()
if (isMacDesktop && !isCalendar) {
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
createRoot(document.getElementById('root')!).render(
  isCalendar ? <CalendarWindow /> : windowLabel === 'motion-about' ? <About /> : <App />,
)

if (import.meta.env.PROD && !isNative && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(new URL('sw.js', document.baseURI)).catch(error => {
    console.warn('Motion offline cache could not start', error)
  })
}
