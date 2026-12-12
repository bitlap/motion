import { invoke } from '@tauri-apps/api/core'
import { isIOS } from '../../platform/runtime'

export type Theme = 'system' | 'light' | 'dark'
export type Preferences = { theme: Theme }

const key = 'motion-preferences'

export function loadPreferences(): Preferences {
  try {
    const raw = window.localStorage.getItem(key)
    const saved = raw ? JSON.parse(raw) : null
    const theme = saved?.theme === 'light' || saved?.theme === 'dark' ? saved.theme : 'system'
    return { theme }
  } catch {
    return { theme: 'system' }
  }
}

export function savePreferences(value: Preferences) {
  window.localStorage.setItem(key, JSON.stringify(value))
}

export const systemTheme = () => window.matchMedia('(prefers-color-scheme: dark)')

export function applyTheme(theme: Theme, dark = systemTheme().matches) {
  document.documentElement.dataset.theme = theme === 'system' ? (dark ? 'dark' : 'light') : theme
  if (isIOS) {
    // CSS 配色与 UIKit 同步；恢复跟随系统时必须清除原生外观覆盖。
    void invoke('plugin:motion-mobile|set_theme', { theme }).catch(error => console.warn('Motion native theme could not update', error))
  }
}
