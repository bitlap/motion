import { invoke } from '@tauri-apps/api/core'
import { isMobile } from '../../platform/runtime'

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
  if (isMobile) {
    // 系统栏跟随页面主题，系统模式同时传递当前实际配色。
    void invoke('plugin:motion-mobile|set_theme', { theme, dark: document.documentElement.dataset.theme === 'dark' }).catch(error => console.warn('Motion native theme could not update', error))
  }
}
