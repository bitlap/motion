import { invoke } from '@tauri-apps/api/core'

export type NoticeSource = 'calendar' | 'tasks' | 'preview'
export type LocalNotice = {
  id: string
  title: string
  body: string
  sound: boolean
  target: string
  at: Date
  test?: boolean
}

// 传递当地日历分量，跨夏令时也在指定的当地时间触发。空数组只撤销同一来源的提醒。
function send(source: NoticeSource, items: LocalNotice[], request: boolean) {
  return invoke<void>('local_notifications', {
    source,
    request,
    items: items.map(({ at, ...rest }) => ({
      ...rest,
      year: at.getFullYear(),
      month: at.getMonth() + 1,
      day: at.getDate(),
      hour: at.getHours(),
      minute: at.getMinutes(),
    })),
  })
}
export const requestNotifications = () => send('preview', [], true)
export const replaceNotifications = (source: NoticeSource, items: LocalNotice[]) => send(source, items, false)
export const notificationError = (reason: unknown) =>
  reason === 'denied'
    ? '请在系统设置的通知中允许 Motion 发送通知'
    : reason === 'bundle'
      ? '请在打包的 Motion 应用中使用系统通知'
      : '无法设置系统通知，请重试'
