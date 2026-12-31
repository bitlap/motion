import { useEffect, useRef, useSyncExternalStore } from 'react'
import { isMacDesktop } from '../../platform/runtime'
import { listenForTaskNotification, notificationError, replaceNotifications } from '../../platform/desktop/notifications'
import type { ProjectSpace } from '../data/model'
import type { Locale } from '../i18n/locale'
import type { ProjectSession } from '../workspace/spaces/spaces'
import { noticeLimit, reminderSettings, taskNotices, type ReminderSettings, type ScheduleCache } from './reminders'
import { taskId } from './tasks'

// 系统授权和默认提醒偏好属于这台设备，不能随资料库同步到其他设备。
const key = 'motion-task-notifications'
function load() {
  try {
    return reminderSettings(JSON.parse(localStorage.getItem(key) || '{}'))
  } catch {
    return reminderSettings()
  }
}
let prefs = isMacDesktop ? load() : reminderSettings()
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
export const useReminderSettings = () => useSyncExternalStore(subscribe, () => prefs)

export function setReminderSettings(patch: Partial<ReminderSettings>) {
  const value = reminderSettings({ ...prefs, ...patch })
  localStorage.setItem(key, JSON.stringify(value))
  prefs = value
  listeners.forEach(fn => fn())
}

export function useTaskReminders(
  spaces: ProjectSpace[],
  getSession: (id: string) => Promise<ProjectSession>,
  locale: Locale,
  today: string,
  report: (error: string) => void,
  open: (space: string, id: string) => Promise<void>,
) {
  const settings = useReminderSettings()
  const openTask = useRef(open)
  openTask.current = open
  useEffect(() => {
    if (!isMacDesktop) return
    return listenForTaskNotification(async target => {
      const ids = JSON.parse(target)
      if (!Array.isArray(ids) || ids.length !== 3 || ids.some(id => typeof id !== 'string')) throw Error()
      await openTask.current(ids[0], taskId(ids[1], ids[2]))
    }, () => report('无法打开待办'))
  }, [report])

  useEffect(() => {
    if (!isMacDesktop) return
    if (!settings.enabled) {
      void replaceNotifications('tasks', []).catch(reason => report(notificationError(reason)))
      return
    }
    let live = true
    let timer: number | undefined
    let refill: number | undefined
    let signature = ''
    const off: (() => void)[] = []
    const cache: ScheduleCache = new Map()
    async function rebuild() {
      const sessions = await Promise.all(spaces.map(space => getSession(space.id)))
      if (!live) return
      if (!off.length) {
        for (const session of sessions) off.push(session.subscribe(queue))
      }
      const sources = sessions.map((session, i) => ({
        id: session.spaceId, name: spaces[i].name, pages: session.snapshot().workspace.pages,
      }))
      const notices = taskNotices(sources, settings, new Date(), locale, cache)
      const next = JSON.stringify(notices)
      if (signature === next) return
      window.clearTimeout(refill)
      if (notices.length === noticeLimit) {
        refill = window.setTimeout(queue, Math.max(0, Math.min(86400000, notices[0].at.getTime() - Date.now())))
      }
      signature = next
      try {
        await replaceNotifications('tasks', notices)
      } catch (reason) {
        if (signature === next) signature = ''
        throw reason
      }
    }
    function queue() {
      if (timer !== undefined) return
      timer = window.setTimeout(() => {
        timer = undefined
        void rebuild().catch(reason => { if (live) report(notificationError(reason)) })
      }, 250)
    }
    function refresh() {
      cache.clear()
      queue()
    }
    queue()
    window.addEventListener('focus', refresh)
    return () => {
      live = false
      off.forEach(stop => stop())
      window.removeEventListener('focus', refresh)
      window.clearTimeout(timer)
      window.clearTimeout(refill)
    }
  }, [settings, spaces, getSession, locale, today, report])
}
