import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { LocalNotice } from '../../platform/desktop/notifications'
import { accessiblePages, dateKey, type Page } from '../data/model'
import { message, type Locale } from '../i18n/locale'
import { pageTasks, type Task } from './tasks'

export const noticeLimit = 60
export const advances = [0, 5, 10, 15, 30, 60, 1440]
export type ReminderSettings = { enabled: boolean; advance: number; time: string; sound: boolean }

export function reminderSettings(value?: Partial<ReminderSettings>): ReminderSettings {
  return {
    enabled: value?.enabled === true,
    advance: typeof value?.advance === 'number' && advances.includes(value.advance) ? value.advance : 0,
    time: typeof value?.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.time) ? value.time : '09:00',
    sound: value?.sound !== false,
  }
}

type Source = { id: string; name: string; pages: Page[] }

type Scheduled = { at: Date; task: Task; space: Source }
export type ScheduleCache = Map<string, { pages: Page[]; items: Scheduled[]; until: number }>

export function taskNotices(
  sources: Source[], prefs: ReminderSettings, now: Date, locale: Locale, cache?: ScheduleCache,
): LocalNotice[] {
  if (!prefs.enabled) return []
  const pending: Scheduled[] = []
  for (const space of sources) {
    // 同一批偏好下只重算有编辑或提醒到时的空间，避免输入时反复遍历其他资料库。
    const previous = cache?.get(space.id)
    if (previous?.pages === space.pages && previous.until > now.getTime()) {
      for (const item of previous.items) pending.push(item)
      continue
    }
    const items: Scheduled[] = []
    let until = Infinity
    for (const page of accessiblePages(space.pages, true)) {
      for (const task of pageTasks(page)) {
        const { due, time, reminderMinutes } = task.data
        if (task.item.checked || !due || reminderMinutes === -1) continue
        const at = new Date(due + 'T' + (time || prefs.time))
        if (!Number.isFinite(at.getTime()) || dateKey(at) !== due) continue
        const minutes = reminderMinutes ?? (time ? prefs.advance : 0)
        // 提前一天保持当地钟点，避免跨夏令时偏移一小时。
        if (minutes === 1440) at.setDate(at.getDate() - 1)
        else at.setTime(at.getTime() - minutes * 60000)
        if (at <= now) continue
        const entry = { at, task, space }
        until = Math.min(until, at.getTime())
        items.push(entry)
        pending.push(entry)
      }
    }
    cache?.set(space.id, { pages: space.pages, items, until })
  }
  // 系统桥按来源最多接收 60 条。只为最近一批生成通知内容和稳定标识。
  pending.sort((a, b) => a.at.getTime() - b.at.getTime())
  return pending.slice(0, noticeLimit).map(({ at, task, space }) => {
    const target = JSON.stringify([space.id, task.page.id, task.item.id])
    const due = [task.data.due, task.data.time].filter(Boolean).join(' ')
    const text = task.item.text.trim().replace(/\s+/g, ' ') || message(locale, '未命名待办', [])
    return {
      id: bytesToHex(sha256(new TextEncoder().encode(target))),
      title: message(locale, '待办提醒', []),
      body: Array.from(text).slice(0, 160).join('') + '\n' + Array.from(space.name).slice(0, 60).join('') + ' · ' + due,
      target,
      sound: prefs.sound,
      at,
    }
  })
}
