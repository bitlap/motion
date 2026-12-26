import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import { CalendarMonth } from '../../shared/extensions/Calendar'
import type { CalendarSettings } from '../../shared/extensions/calendar-settings'
import { useTranslation, type Locale } from '../../shared/i18n'
import { applyTheme, systemTheme, type Theme } from '../../shared/ui/preferences'

type CalendarView = { locale: Locale; theme: Theme; settings: CalendarSettings }

export function CalendarWindow() {
  const t = useTranslation()
  const [view, setView] = useState<CalendarView>()
  const [failed, setFailed] = useState(false)
  function close(openSettings = false) {
    void invoke('close_macos_calendar', { openSettings }).catch(console.error)
  }

  useEffect(() => {
    let active = true
    void invoke<CalendarView>('get_macos_calendar').then(config => {
      if (active) setView(config)
    }).catch(error => {
      console.error(error)
      if (active) setFailed(true)
    })
    const escape = (event: KeyboardEvent) => {
      if (event.isComposing || event.key !== 'Escape') return
      event.preventDefault()
      close()
    }
    window.addEventListener('keydown', escape)
    return () => {
      active = false
      window.removeEventListener('keydown', escape)
    }
  }, [])

  useEffect(() => {
    if (!view) return
    document.documentElement.lang = view.locale
    const media = systemTheme()
    const update = () => applyTheme(view.theme, media.matches)
    update()
    if (view.theme !== 'system') return
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [view])

  return <div className="calendar-window-root">
    {view && <CalendarMonth locale={view.locale} settings={view.settings} openSettings={() => close(true)} />}
    {failed && <p className="calendar-window-error">{t('无法打开月历')}</p>}
  </div>
}
