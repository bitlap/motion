import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { translate as t } from '../../i18n'

export const durations = [7, 30, 90, 180, 365, 0]
export const defaultCardShortcut = 'Shift+Super+KeyV'
export type ClipboardConfig = { direct?: boolean; ocr?: boolean; nextShortcut?: string; days: number; protect: boolean; shortcut: string | null; boards: string[] }
export function readClipboardConfig(raw?: Partial<ClipboardConfig>): ClipboardConfig {
  return {
    ...(raw?.direct === true && { direct:true }),
    ...(raw?.ocr === true && { ocr:true }),
    ...(typeof raw?.nextShortcut === 'string' && raw.nextShortcut && { nextShortcut:raw.nextShortcut }),
    days: durations.includes(raw?.days ?? -1) ? raw!.days! : 365,
    protect: raw?.protect !== false,
    // 旧版未配置时保存空字符串。新版用 null 保留用户主动清除的选择。
    shortcut: raw?.shortcut === null ? null :
      typeof raw?.shortcut === 'string' && raw.shortcut ? raw.shortcut : defaultCardShortcut,
    boards: Array.isArray(raw?.boards) ? raw.boards.filter(x => typeof x === 'string') : [],
  }
}
export async function configureClipboard(config: ClipboardConfig, enabled: boolean, options: { persist?: boolean; activating?: boolean } = {}) {
  const apply = (value: ClipboardConfig) =>
    invoke<void>('clipboard_configure', { config: { ...value, enabled }, persist: !!options.persist })
  // 启动时只停用发生冲突的绑定。手动修改失败保留原设置，交给用户重新选择。
  let next = config
  for (;;) {
    try {
      await apply(next)
      return next === config ? undefined : next
    } catch (error) {
      if (!enabled || !options.activating) throw error === 'next-shortcut' ? 'shortcut' : error
      if (error === 'next-shortcut' && next.nextShortcut) next = { ...next, nextShortcut: '' }
      else if (error === 'shortcut' && next.shortcut) next = { ...next, shortcut: null }
      else throw error
    }
  }
}
export const kinds = { text: '文本', image: '图片', code: '代码', file: '文件', link: '链接', color: '颜色' }
export type Clip = {
  id: number; title?: string; copies?: number; day: string; stamp: number; source: string; format: string; summary: string
  kind: keyof typeof kinds; groups: string[]; size: number; thumb: string | null
}
export type InsertClip = (item: Clip, bytes: ArrayBuffer) => Promise<void>
export type Result = {
  snapshot?: number; sources?: string[]
  items: Clip[]; icons: Record<string, string>; days: Record<string, number>; page: number; limit: number
  total: number; today: number; favorites: number; matched: number; protected: number; maxId: number
}
export type Filter = { source?: string; query?: string; kind?: string; group?: string; favorite?: boolean; since?: number; until?: number; page?: number; day?: string; maxId?: number }
export type Edit = {action:'rename'; id:number; title:string} | {action:'text';id:number;text:string}
  | {action:'batch'; ids:number[];group?:string;remove?:boolean}
  | { action: 'star'; id: number; groups: string[] } | { action: 'clear'; filter: Filter; protect: boolean }
  | { action: 'delete'; id: number } | { action: 'undo'; token: number }

export const openCards = (manage = false) => invoke<void>('clipboard_panel', { manage })
export const bodyOf = (id: number) => invoke<ArrayBuffer>('clipboard_body', { id })
export const copyClip = (id: number) => invoke<void>('clipboard_copy', { id })
export function fileLabel(url: string, full = false) {
  const name = full ? url.replace(/^file:\/\//, '') : url.split('/').filter(Boolean).pop() || url
  try { return decodeURIComponent(name) } catch { return name }
}
export function titleOfClip(c: Clip) {
  if (c.title) return c.title
  if (c.kind === 'image') return t('图片') + ' · PNG'
  if (c.kind === 'file') {
    const first = c.summary.split('\n', 1)[0]
    const count = c.format?.match(/× (\d+)$/)?.[1]
    const name = fileLabel(first)
    return count ? name + ' · ' + t('{0} 个文件', Number(count)) : name
  }
  return c.summary.replace(/\s+/g, ' ').trim() || t(kinds[c.kind])
}
export function timeRange(days: number) {
  if (!days) return {}
  const base = new Date()
  const start = (offset: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset).getTime()
  return days === -1 ? { since: start(-1), until: start(0) } : { since: start(1 - days) }
}
export function dayName(day: string, locale: string) {
  const date = new Date(day + 'T00:00:00')
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return t('今天')
  today.setDate(today.getDate() - 1)
  return date.toDateString() === today.toDateString() ? t('昨天') : date.toLocaleDateString(locale, { dateStyle: 'medium' })
}
export function boardName(id: string) {
  return id === 'common' ? t('常用') : id === 'snippets' ? t('代码片段') : id === 'design' ? t('设计素材') : id
}

export function useHistory(tray = false) {
  const [filter, set] = useState<Filter>({})
  const [result, display] = useState<Result>()
  const [revision, refresh] = useState(0)
  const [error, fail] = useState('')
  const [selected, select] = useState<number>()
  const [loading, busy] = useState(true)
  const params = JSON.stringify({ ...filter, thumbnails: tray })
  const current = result?.items.find(i => i.id === selected) ?? result?.items[0]
  useEffect(() => {
    if (tray) return
    const off = getCurrentWindow().listen('clipboard-change', () => refresh(x => x + 1))
    return () => { void off.then(fn => fn()) }
  }, [tray])
  useEffect(() => {
    // 快速键入时合并查询，晚到的旧响应不能覆盖新的筛选结果。
    let alive = true
    busy(true)
    const timer = setTimeout(() => {
      void invoke<Result>('clipboard_history', { filter: JSON.parse(params) }).then(page => {
        if (alive) { display(page); fail('') }
      }).catch(() => { if (alive) {display(undefined); fail(t('无法读取剪贴板历史'))} }).finally(() => { if (alive) busy(false) })
    }, JSON.parse(params).query ? 170 : 0)
    return () => { clearTimeout(timer); alive = false }
  }, [params, revision])
  function change(fields: Filter) {
    select(undefined)
    set(old => ({ ...old, page: 0, ...fields }))
  }
  async function edit(edit: Edit) {
    const response = await invoke<[number, number]>('clipboard_edit', { edit })
    if (tray) refresh(x => x + 1)
    return response
  }
  return { filter, change, result, error, current, select, loading, edit }
}
