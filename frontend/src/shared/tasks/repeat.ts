import { dateKey, type TaskRepeat } from '../data/model'

const day = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const calendarDate = (value?: string) => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && iso(Date.parse(value)) === value

export function validRepeat(rule: TaskRepeat, due?: string) {
  return !!rule && calendarDate(due) &&
    ['day', 'weekday', 'week', 'month', 'year'].includes(rule.unit) &&
    Number.isInteger(rule.interval) && rule.interval >= 1 && rule.interval <= 999 &&
    (rule.unit !== 'weekday' || rule.interval === 1) &&
    (rule.anchorDay === undefined || (Number.isInteger(rule.anchorDay) && rule.anchorDay >= 1 && rule.anchorDay <= 31)) &&
    (rule.until === undefined || calendarDate(rule.until)) &&
    (rule.weekdays === undefined || (rule.unit === 'week' && Array.isArray(rule.weekdays) &&
      rule.weekdays.length > 0 && rule.weekdays.length <= 7 &&
      rule.weekdays.every(n => Number.isInteger(n) && n >= 1 && n <= 7)))
}

// 用本地日期确定今天，按 UTC 日历计算日期差，避免夏令时和逐日追赶逾期任务。
export function nextDue(due: string, rule: TaskRepeat, today = dateKey(new Date())): string | undefined {
  if (!validRepeat(rule, due)) return
  const start = Date.parse(due)
  const after = Math.max(start, Date.parse(today))
  const { interval, unit } = rule
  let next: number
  if (unit === 'month' || unit === 'year') {
    const origin = new Date(start)
    const current = new Date(after)
    const months = (current.getUTCFullYear() - origin.getUTCFullYear()) * 12 + current.getUTCMonth() - origin.getUTCMonth()
    const period = unit === 'month' ? interval : interval * 12
    const candidate = (offset: number) => {
      const value = new Date(start)
      // 1 月 31 日遇到短月暂落在月末，3 月仍回到 31 日。
      value.setUTCMonth(origin.getUTCMonth() + offset + 1, 0)
      value.setUTCDate(Math.min(rule.anchorDay ?? origin.getUTCDate(), value.getUTCDate()))
      return value.getTime()
    }
    const offset = Math.floor(months / period) * period
    next = candidate(offset)
    if (next <= after) next = candidate(offset + period)
  } else if (unit === 'weekday') {
    next = after + day
    while ([0, 6].includes(new Date(next).getUTCDay())) next += day
  } else if (unit === 'week' && rule.weekdays) {
    const monday = start - ((new Date(start).getUTCDay() + 6) % 7) * day
    const period = interval * 7 * day
    next = Math.min(...rule.weekdays.map(n => {
      const first = monday + (n - 1) * day
      return first + (Math.floor((after - first) / period) + 1) * period
    }))
  } else {
    const period = (unit === 'day' ? 1 : 7) * interval * day
    next = start + (Math.floor((after - start) / period) + 1) * period
  }
  if (!Number.isFinite(next) || next > Date.parse('9999-12-31')) return
  const result = iso(next)
  return !rule.until || result <= rule.until ? result : undefined
}
