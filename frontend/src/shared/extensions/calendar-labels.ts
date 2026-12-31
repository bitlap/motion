import type { Locale } from '../i18n/locale'
import { addCalendarDays, lunarDayLabel, lunarDays } from './calendar-dates'
import { lunarStarts, solarDays, type HolidayYear } from './calendar-data'
import type { CalendarSettings } from './calendar-settings'
import { dateId } from './holiday-schedules'

const solarNames = '小寒 大寒 立春 雨水 惊蛰 春分 清明 谷雨 立夏 小满 芒种 夏至 小暑 大暑 立秋 处暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至'.split(' ')
const monthNames = '正月 二月 三月 四月 五月 六月 七月 八月 九月 十月 冬月 腊月'.split(' ')
const fixed: Record<string, string> = { '01-01': '元旦', '05-01': '劳动节', '10-01': '国庆节' }
const traditional: Record<string, string> = {
  '1-1': '春节', '1-15': '元宵节', '2-2': '龙抬头', '5-5': '端午节', '7-7': '七夕',
  '7-15': '中元节', '8-15': '中秋节', '9-9': '重阳节', '12-8': '腊八节',
}

export function solarTerm(date: Date) {
  const days = solarDays[date.getFullYear()]
  const index = date.getMonth() * 2 + (date.getDate() > 15 ? 1 : 0)
  return days?.[index] === date.getDate() ? solarNames[index] : ''
}

// 采用当地日历上的年月日查表。Intl 的不同 ICU 版本在部分新月日期上会相差一天。
export function lunarDate(date: Date) {
  const year = date.getFullYear()
  const starts = lunarStarts[year]
  if (!starts) return
  const offset = (Date.UTC(year, date.getMonth(), date.getDate()) - Date.UTC(year, 0, 1)) / 86400000
  let i = starts.length - 1
  while (i > 0 && starts[i][0] > offset) i--
  const [start, month] = starts[i]
  const day = offset - start + 1
  const label = day === 1 ? (month < 0 ? '闰' : '') + monthNames[Math.abs(month) - 1] : lunarDays[day - 1]
  const festival = month === 12 && starts[i + 1]?.[0] === offset + 1 ? '除夕' : traditional[month + '-' + day]
  return { label, festival, full: (month < 0 ? '闰' : '') + monthNames[Math.abs(month) - 1] + lunarDays[day - 1] }
}

const ukNames: Record<string, string> = {
  'New Year’s Day': '元旦', 'Good Friday': '耶稣受难日', 'Easter Monday': '复活节星期一',
  'Early May bank holiday': '五月初银行假日', 'Spring bank holiday': '春季银行假日',
  'Summer bank holiday': '夏季银行假日', 'Christmas Day': '圣诞节', 'Boxing Day': '节礼日',
  'Platinum Jubilee bank holiday': '白金禧年假日',
  'Bank Holiday for the State Funeral of Queen Elizabeth II': '女王国葬假日',
  'Bank holiday for the coronation of King Charles III': '国王加冕假日',
}
const shortNames: Record<string, string> = {
  '马丁·路德·金纪念日': '金博士', '华盛顿诞辰': '总统日', '阵亡将士纪念日': '纪念日',
  '哥伦布日': '哥伦布', '退伍军人节': '退伍日', '耶稣受难日': '受难日', '复活节星期一': '复活节',
  '耶稣升天节': '升天节', '圣灵降临节星期一': '圣灵节', '欧洲胜利日': '胜利日', '法国国庆日': '国庆日',
  '圣母升天节': '圣母升天', '停战纪念日': '停战日', '德国统一日': '统一日', '圣诞节次日': '圣诞次日',
  '五月初银行假日': '五月初', '春季银行假日': '春假', '夏季银行假日': '夏假',
}
const englishShort: Record<string, string> = {
  '阵亡将士纪念日': 'Mem.', '六月节': 'Jun19', '哥伦布日': 'Col.', '退伍军人节': 'Vets',
  '耶稣受难日': 'Fri.', '耶稣升天节': 'Asc.', '圣灵降临节星期一': 'Whit', '欧洲胜利日': 'VE',
  '法国国庆日': 'July 14', '圣母升天节': 'Aug 15', '诸圣节': 'Saints', '停战纪念日': 'Arm.',
  '德国统一日': 'Unity', '圣诞节次日': 'Xmas', '五月初银行假日': 'May', '春季银行假日': 'Spring', '夏季银行假日': 'Bank',
  '元旦': 'NYD', '春节': 'CNY', '除夕': 'Eve', '圣诞节': 'Xmas', '马丁·路德·金纪念日': 'MLK',
  '华盛顿诞辰': 'Pres.', '独立日': 'Ind.', '劳动节': 'Labor', '国庆节': 'Nat’l', '复活节星期一': 'Easter',
  '感恩节': 'Thx.', '节礼日': 'Box.', '端午节': 'Boat', '中秋节': 'Moon',
}

function holidayRange(date: Date, days: HolidayYear, locale: Locale) {
  const name = days[dateId(date)].name
  const belongs = (d: Date) => {
    const item = days[dateId(d)]
    return item?.name === name && !item.work
  }
  let start = date, end = date, count = 1
  while (belongs(addCalendarDays(start, -1))) { start = addCalendarDays(start, -1); count++ }
  while (belongs(addCalendarDays(end, 1))) { end = addCalendarDays(end, 1); count++ }
  const format = (d: Date) => (d.getMonth() + 1) + '/' + d.getDate()
  const dates = format(start) + (count > 1 ? ' – ' + format(end) : '')
  return dates + ' · ' + (locale === 'en' ? count + (count === 1 ? ' day off' : ' days off') : '放假 ' + count + ' 天')
}

export function dayInfo(date: Date, settings: CalendarSettings, days: HolidayYear, lunar: Intl.DateTimeFormat,
  locale: Locale, translate: (key: string) => string) {
  const cn = !settings.holidayRegion || settings.holidayRegion === 'CN'
  const enabled = settings.showHolidays !== false
  const entry = enabled ? days[dateId(date)] : undefined
  const name = entry ? ukNames[entry.name] ?? entry.name : ''
  const solar = solarTerm(date)
  const term = settings.showSolarTerms !== false ? solar : ''
  const moon = lunarDate(date)
  const lunarText = settings.showLunar ? moon?.label ?? lunarDayLabel(date, lunar) : ''
  const festival = !enabled ? '' : cn
    ? fixed[dateId(date).slice(5)] || moon?.festival || (solar === '清明' ? '清明节' : '')
    : name
  const label = festival || term
  const short = locale === 'en' ? englishShort[label] ?? (cn ? label : translate(label)) : shortNames[label] ?? label
  const headline = [...new Set([name, festival, term === '清明' && festival === '清明节' ? '' : term].filter(Boolean))].map(translate).join(' · ')
  const detail = entry ? entry.work ? translate('调休上班') : holidayRange(date, days, locale) : ''
  return {
    mark: !entry ? '' : entry.work ? 'work' : 'off',
    label: label ? short : lunarText,
    kind: festival ? 'festival' : term ? 'solar' : '',
    headline, detail, lunarText,
  }
}
