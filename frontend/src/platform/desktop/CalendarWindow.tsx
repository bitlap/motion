import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { useEffect, useLayoutEffect, useState } from 'react'
import { CalendarMonth } from '../../shared/extensions/Calendar'
import type { CalendarSettings } from '../../shared/extensions/calendar-settings'
import type { Locale } from '../../shared/i18n'
import { applyTheme, systemTheme, type Theme } from '../../shared/ui/preferences'
import '../../shared/extensions/extensions.css'
import '../../shared/ui/styles.css'
import '../../shared/ui/theme.css'

type CalendarView = { enabled: boolean; locale: Locale; theme: Theme; settings: CalendarSettings; space: string }
type Opening = [number, CalendarView, string | null, boolean]

function close(openSettings = false) {
  void invoke('close_macos_calendar', { openSettings }).catch(console.error)
}

export function CalendarWindow() {
  const [opening, setOpening] = useState<Opening>()
  useEffect(() => {
    let active = true
    const listener = getCurrentWebviewWindow().listen<Opening>('motion-calendar-open', ({ payload }) => {
      if (active) setOpening(payload)
    })
    void listener.then(() => {
      if (active) return invoke('macos_calendar_ready', { number: null })
    }).catch(console.error)
    const escape = (event: KeyboardEvent) => {
      if (!event.isComposing && event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', escape)
    return () => {
      active = false
      window.removeEventListener('keydown', escape)
      void listener.then(off => off(), () => undefined)
    }
  }, [])

  useLayoutEffect(() => {
    if (!opening) return
    const [number, view] = opening
    document.documentElement.lang = view.locale
    const media = systemTheme()
    const update = () => applyTheme(view.theme, media.matches)
    update()
    if (view.theme === 'system') media.addEventListener('change', update)
    // 让 WebKit 先合成一次带主题的月历。不可见窗口可能暂停帧回调，保留超时兜底。
    let done = false
    const reveal = () => {
      if (done) return
      done = true
      void invoke('macos_calendar_ready', { number }).catch(console.error)
    }
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(reveal) })
    const timer = setTimeout(reveal, 180)
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      media.removeEventListener('change', update)
    }
  }, [opening])

  if (!opening) return null
  const [number, view, date, hover] = opening
  return <div className="calendar-window-root" key={number}>
    <CalendarMonth
      panel={{ number, space: view.space, date: date ?? undefined, hover, readOnly: !view.enabled }}
      locale={view.locale}
      settings={view.enabled ? view.settings : { ...view.settings, showTasks: false }}
      openSettings={() => close(true)}
    />
  </div>
}
