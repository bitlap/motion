import { createRoot } from 'react-dom/client'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import App from './workspace/App'
import { applyLanguage } from './i18n'
import { About } from './ui/About'
import { applyTheme, loadPreferences } from './ui/preferences'
import { isDesktop } from './data/storage'
import './ui/styles.css'
import './ui/theme.css'

applyTheme(loadPreferences().theme)
const isAbout = isDesktop && getCurrentWebviewWindow().label === 'motion-about'
if (!isAbout) applyLanguage()
if (isDesktop) document.addEventListener('contextmenu', event => {
  if (!(event.target instanceof Element) || !event.target.closest('a[href], input, textarea, [contenteditable="true"]')) {
    event.preventDefault()
  }
})
createRoot(document.getElementById('root')!).render(isAbout ? <About /> : <App />)

if (import.meta.env.PROD && !isDesktop && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(new URL('sw.js', document.baseURI)).catch(error => {
    console.warn('Motion offline cache could not start', error)
  })
}
