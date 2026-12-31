import { useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { notificationError, replaceNotifications, type LocalNotice } from '../../platform/desktop/notifications'
import { message, type Locale } from '../i18n/locale'
import type { CalendarSettings } from './calendar-settings'
import { addCalendarDays } from './calendar-dates'
import type { HolidayYear } from './calendar-data'
import { dateId, loadSchedules, schedule, updateSchedules } from './holiday-schedules'

export function nextHoliday(days: HolidayYear, today: Date) {
  for (let n = 1; n <= 366; n++) {
    const date = addCalendarDays(today, n)
    const item = days[dateId(date)]
    const previous = days[dateId(addCalendarDays(date, -1))]
    if (item && !item.work && (!previous || previous.work)) return { ...item, distance: n }
  }
}

// 仅使用已发布的休假、补班标记。连续休假合为一段，最后一天和次日补班重合时合并提醒。
export function holidayNotices(s: CalendarSettings, days: HolidayYear, now: Date, locale: Locale) {
  const t = (key: string, ...args: (string | number)[]) => message(locale, key, args)
  const [hour, minute] = (s.reminderTime ?? '20:00').split(':').map(Number)
  const notices: LocalNotice[] = []
  const short = (day: Date) => day.toLocaleDateString(locale, { month: 'short', day: 'numeric' })
  const off = (day: Date) => {
    const entry = days[dateId(day)]
    return entry && !entry.work ? entry : undefined
  }
  for (let n = 0; n < 90; n++) {
    const at = addCalendarDays(now, n)
    at.setHours(hour, minute, 0, 0)
    if (at <= now) continue
    const day = addCalendarDays(at, s.advance ?? 1)
    const target = dateId(day)
    const previous = off(addCalendarDays(day, -1))
    const holiday = off(day)
    const work = days[target]?.work
    const when = (s.advance ?? 1) === 1 ? t('明天') : short(day)
    let title = '',
      body = ''
    if (holiday && !previous && s.remindStart) {
      let count = 1
      while (off(addCalendarDays(day, count))) count++
      title = t('假期提醒')
      body =
        count === 1
          ? t('{0}放假一天（{1}）', t(holiday.name), short(day))
          : t(
              '{0}开始放假，共 {1} 天（{2} – {3}）',
              t(holiday.name),
              count,
              short(day),
              short(addCalendarDays(day, count - 1)),
            )
    } else if (work && s.remindWork) {
      title = t('调休上班提醒')
      body = t('{0}调休上班，记得设置闹钟', when)
    } else if (previous && !holiday && s.remindEnd) {
      title = t('假期结束提醒')
      body = t('{0}假期结束于 {1}', t(previous.name), short(addCalendarDays(day, -1)))
    }
    if (title) notices.push({ id: target, title, body, at, target, sound: s.sound !== false })
  }
  return notices
}

export function useHolidayNotifications(
  settings: CalendarSettings | undefined,
  enabled: boolean,
  locale: Locale,
  today: string,
  report: (message: string) => void,
) {
  const region = settings?.holidayRegion ?? 'CN'
  const { remindStart, remindEnd, remindWork, reminderTime, advance, sound } = settings ?? {}
  const ready = !!settings
  useEffect(() => {
    if (!ready) return
    let live = true
    async function rebuild() {
      const now = new Date()
      let requests: LocalNotice[] = []
      if (enabled && (remindStart || remindEnd || remindWork)) {
        await loadSchedules(region, now.getFullYear())
        await updateSchedules(region, now, (year) => invoke('fetch_macos_holidays', { region, year }))
        await loadSchedules(region, now.getFullYear())
        const prefs = { remindStart, remindEnd, remindWork, reminderTime, advance, sound }
        requests = holidayNotices(prefs, schedule(region, now.getFullYear()), now, locale)
      }
      if (live) await replaceNotifications('calendar', requests)
    }
    void rebuild().catch((reason) => {
      if (live) report(notificationError(reason))
    })
    return () => {
      live = false
    }
  }, [ready, enabled, region, locale, today, remindStart, remindEnd, remindWork, reminderTime, advance, sound, report])
}
