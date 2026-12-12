import { AppInformation } from '../../shared/ui/AppInformation'
import { useEffect } from 'react'
import { applyTheme, loadPreferences, systemTheme } from '../../shared/ui/preferences'

// 桌面关于窗口与应用设置复用版本、作者和许可说明，避免平台间内容漂移。
export function About() {
  useEffect(() => {
    // 独立窗口也响应主窗口和系统的主题变化，不保留打开时的旧配色。
    const media = systemTheme()
    const refresh = () => applyTheme(loadPreferences().theme, media.matches)
    refresh()
    media.addEventListener('change', refresh)
    window.addEventListener('storage', refresh)
    return () => {
      media.removeEventListener('change', refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [])
  return <main className="about-window"><AppInformation /></main>
}
