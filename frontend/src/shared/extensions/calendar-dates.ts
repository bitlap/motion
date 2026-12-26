// 用本地日期和日历日运算，避免夏令时切换时按固定毫秒数计算日期。
export const calendarDay = (year: number, month: number, day: number) => new Date(year, month, day, 12)
export const addCalendarDays = (date: Date, days: number) => calendarDay(date.getFullYear(), date.getMonth(), date.getDate() + days)
export const calendarDateKey = (date: Date) => [date.getFullYear(), date.getMonth(), date.getDate()].join('-')

export function shiftCalendarMonth(date: Date, offset: number) {
  const target = calendarDay(date.getFullYear(), date.getMonth() + offset, 1)
  const lastDay = calendarDay(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  return calendarDay(target.getFullYear(), target.getMonth(), Math.min(date.getDate(), lastDay))
}

export function calendarWeeks(date: Date, weekStart: number) {
  const first = calendarDay(date.getFullYear(), date.getMonth(), 1)
  const start = addCalendarDays(first, -(first.getDay() - weekStart + 7) % 7)
  return Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, day) => addCalendarDays(start, week * 7 + day)))
}

export function isoWeek(date: Date) {
  const thursday = addCalendarDays(date, 3 - (date.getDay() + 6) % 7)
  const day = Date.UTC(thursday.getFullYear(), thursday.getMonth(), thursday.getDate())
  return Math.ceil(((day - Date.UTC(thursday.getFullYear(), 0, 1)) / 86400000 + 1) / 7)
}

export const lunarDays = ['初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十']

export function lunarDayLabel(date: Date, formatter: Intl.DateTimeFormat) {
  if (formatter.resolvedOptions().calendar !== 'chinese') return ''
  const parts = formatter.formatToParts(date)
  // WebKit 会直接给出「初一」「廿三」等日名，其他引擎可能返回阿拉伯数字。
  const value = parts.find(part => part.type === 'day')?.value.trim()
  if (!value) return ''
  const day = /^\d+$/.test(value) ? lunarDays[Number(value) - 1] : value
  return day === '初一' ? (parts.find(part => part.type === 'month')?.value ?? day) : (day ?? '')
}
