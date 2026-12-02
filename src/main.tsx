import { createRoot } from 'react-dom/client'
import App from './workspace/App'
import { applyTheme, loadPreferences } from './ui/preferences'
import { isDesktop } from './data/storage'
import './ui/styles.css'
import './ui/theme.css'

applyTheme(loadPreferences().theme)
createRoot(document.getElementById('root')!).render(<App />)

if (import.meta.env.PROD && !isDesktop && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(new URL('sw.js', document.baseURI)).catch(error => {
    console.warn('Motion offline cache could not start', error)
  })
}
