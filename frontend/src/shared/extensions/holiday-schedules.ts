import { invoke } from '@tauri-apps/api/core'
import { addCalendarDays, calendarDay } from './calendar-dates'
import { published, type HolidayYear } from './calendar-data'
import type { HolidayRegion } from './calendar-settings'

export function dateId(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

// 按公历计算复活节，所有日期使用本地中午，避免跨时区或夏令时导致偏移。
function easter(year: number) {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  return calendarDay(year, 2, h + l - 7 * m + 22)
}

function nationalHolidays(region: 'US' | 'FR' | 'DE', year: number) {
  const days: HolidayYear = {}
  const put = (date: Date, name: string) => { days[dateId(date)] = { name } }
  const fixed = (month: number, day: number, name: string) => {
    const date = calendarDay(year, month - 1, day)
    // 美国联邦周一至周五工作制，周六提前到周五，周日顺延至周一。
    const offset = region !== 'US' ? 0 : date.getDay() === 6 ? -1 : date.getDay() === 0 ? 1 : 0
    put(addCalendarDays(date, offset), name)
  }
  fixed(1, 1, '元旦')
  fixed(12, 25, '圣诞节')
  if (region === 'US') {
    const nth = (month: number, n: number, weekday = 1) => {
      const start = calendarDay(year, month - 1, 1)
      return addCalendarDays(start, (weekday - start.getDay() + 7) % 7 + 7 * (n - 1))
    }
    put(nth(1, 3), '马丁·路德·金纪念日')
    put(nth(2, 3), '华盛顿诞辰')
    put(addCalendarDays(nth(6, 1), -7), '阵亡将士纪念日')
    if (year >= 2021) fixed(6, 19, '六月节')
    fixed(7, 4, '独立日')
    put(nth(9, 1), '劳动节')
    put(nth(10, 2), '哥伦布日')
    fixed(11, 11, '退伍军人节')
    put(nth(11, 4, 4), '感恩节')
  } else {
    const sunday = easter(year)
    put(addCalendarDays(sunday, 1), '复活节星期一')
    put(addCalendarDays(sunday, 39), '耶稣升天节')
    put(addCalendarDays(sunday, 50), '圣灵降临节星期一')
    fixed(5, 1, '劳动节')
    if (region === 'FR') {
      fixed(5, 8, '欧洲胜利日')
      fixed(7, 14, '法国国庆日')
      fixed(8, 15, '圣母升天节')
      fixed(11, 1, '诸圣节')
      fixed(11, 11, '停战纪念日')
    } else {
      put(addCalendarDays(sunday, -2), '耶稣受难日')
      fixed(10, 3, '德国统一日')
      fixed(12, 26, '圣诞节次日')
    }
  }
  return days
}

type PublishedRegion = keyof typeof published
const storageKey = (region: PublishedRegion, year: number) => region + '-' + year

// 只有完整的年度公告才能替代缺少的年份。不能用预测的周末推算中国调休。
export function parseYear(region: PublishedRegion, year: number, raw: unknown): HolidayYear | undefined {
  if (!raw || typeof raw !== 'object') return
  const cn = region === 'CN'
  if (cn && (Reflect.get(raw, 'year') !== year || !Array.isArray(Reflect.get(raw, 'papers'))
    || !Reflect.get(raw, 'papers').some((url: unknown) => typeof url === 'string' && /^https?:\/\/www\.gov\.cn\//.test(url)))) return
  const entries = cn ? Reflect.get(raw, 'days') : Reflect.get(raw, 'england-and-wales')?.events
  if (!Array.isArray(entries)) return
  const days: HolidayYear = {}
  for (const item of entries) {
    const date = item?.date
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return
    if (!cn && !date.startsWith(year + '-')) continue
    // 元旦连休可能从上年十二月开始，例如 2023 年的公告包含 2022-12-31。
    const [dateYear, month, day] = date.split('-').map(Number)
    if (dateYear !== year && !(cn && dateYear === year - 1 && month === 12 && day >= 25)) return
    const name = cn ? item.name : item.title
    if (dateId(calendarDay(dateYear, month - 1, day)) !== date || days[date] ||
      typeof name !== 'string' || !name.trim() || name.length > 90 ||
      (cn && typeof item.isOffDay !== 'boolean')) return
    days[date] = cn && !item.isOffDay ? { name, work: true } : { name }
  }
  const off = Object.values(days).filter(d => !d.work)
  if (cn && !['元旦', '春节', '劳动节', '国庆节'].every(key => off.some(d => d.name.includes(key)))) return
  if (off.length >= (cn ? 15 : 8) && off.length <= 60) return days
}

const cached = new Map<string, HolidayYear>()
export const clearHolidayMemory = () => cached.clear()
type Cache = { data?: unknown; attempt?: string }

function savedYear(region: PublishedRegion, year: number) {
  return published[region][year] || cached.get(storageKey(region, year))
}

function cache(region: PublishedRegion, year: number, entry: Cache = {}) {
  return invoke<Cache>('holiday_cache', { region, year, ...entry })
}

export async function loadSchedules(region: HolidayRegion, year: number) {
  if (region !== 'CN' && region !== 'GB') return false
  let changed = false
  for (const y of [year - 1, year, year + 1]) {
    if (savedYear(region, y) || y < 2022 || y > 2100) continue
    const entry = await cache(region, y).catch(() => undefined)
    const days = parseYear(region, y, entry?.data)
    if (days) {
      cached.set(storageKey(region, y), days)
      changed = true
    }
  }
  return changed
}

export function hasSchedule(region: HolidayRegion, year: number) {
  return (region !== 'CN' && region !== 'GB') || !!savedYear(region, year)
}

export function schedule(region: HolidayRegion, year: number) {
  const days: HolidayYear = {}
  // 元旦补休可能落在前一年的最后一个周五，首尾两行也可能包含相邻年份。
  for (let y = year - 1; y <= year + 1; y++) {
    Object.assign(days, region === 'CN' || region === 'GB' ? savedYear(region, y) : nationalHolidays(region, y))
  }
  return days
}

export async function updateSchedules(region: HolidayRegion, now: Date, fetchYear: (year: number) => Promise<unknown>) {
  if (region !== 'CN' && region !== 'GB') return false
  let changed = false
  const current = now.getFullYear()
  for (const year of [current, current + 1]) {
    if (savedYear(region, year) || (region === 'CN' && year > current && now.getMonth() < 9)) continue
    const key = storageKey(region, year)
    try {
      // 离线或公告尚未发布时每天只重试一次，不阻塞日历打开。
      const entry = await cache(region, year)
      const existing = parseYear(region, year, entry.data)
      if (existing) {
        cached.set(key, existing)
        changed = true
        continue
      }
      if (entry.attempt === dateId(now)) continue
      await cache(region, year, { attempt: dateId(now) })
      const data = await fetchYear(year)
      const days = parseYear(region, year, data)
      if (!days) continue
      await cache(region, year, { data })
      cached.set(key, days)
      changed = true
    } catch { /* 缓存不可用或网络中断时继续使用本地数据。 */ }
  }
  return changed
}
