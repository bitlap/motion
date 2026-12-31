export const calendarOptions = {
  showDate: '显示日期',
  showWeekday: '显示星期',
  showSeconds: '显示秒数',
  twelveHour: '使用 12 小时制',
  mondayFirst: '每周从周一开始',
  showLunar: '显示农历',
  showWeeks: '显示周数',
  showHolidays: '显示节假日和调休',
  showSolarTerms: '显示二十四节气',
} as const

export const holidayRegions = {
  CN: '中国大陆',
  US: '美国（联邦）',
  GB: '英国（英格兰和威尔士）',
  FR: '法国（本土）',
  DE: '德国（全国）',
} as const
export type HolidayRegion = keyof typeof holidayRegions
export type SharedCalendarSettings = Partial<Record<keyof typeof calendarOptions, boolean>> & {
  holidayRegion?: HolidayRegion
}

export function readSharedCalendarSettings(value: unknown): SharedCalendarSettings {
  const saved = value && typeof value === 'object' ? value : {}
  const region = Reflect.get(saved, 'holidayRegion')
  return {
    ...Object.fromEntries(Object.keys(calendarOptions).map((key) => [key, Reflect.get(saved, key) === true])),
    showHolidays: Reflect.get(saved, 'showHolidays') !== false,
    showSolarTerms: Reflect.get(saved, 'showSolarTerms') !== false,
    holidayRegion:
      typeof region === 'string' && Object.hasOwn(holidayRegions, region) ? (region as HolidayRegion) : 'CN',
  }
}

// 快捷键、状态栏布局、通知授权和提醒策略仅适用于本机。沿用已有的云端字段白名单。
export const clockParts = ['date', 'weekday', 'lunar', 'time', 'text'] as const
export type ClockPart = (typeof clockParts)[number]
export type CalendarSettings = SharedCalendarSettings & {
  order?: ClockPart[]
  showTime?: boolean
  clockLunar?: boolean
  showText?: boolean
  text?: string
  dateFormat?: 'short' | 'numeric' | 'iso'
  hover?: boolean
  shortcut?: string
  showTasks?: boolean
  size?: 'compact' | 'standard' | 'large'
  appearance?: 'app' | 'light' | 'dark' | 'system'
  font?: number
  weekend?: string
  hideFooter?: boolean
  animate?: boolean
  remindStart?: boolean
  remindEnd?: boolean
  remindWork?: boolean
  reminderTime?: string
  advance?: number
  sound?: boolean
}
export const visibleParts = (s: CalendarSettings) =>
  (s.order ?? clockParts).filter(
    (part) =>
      ({
        date: s.showDate,
        weekday: s.showWeekday,
        time: s.showTime !== false,
        lunar: s.clockLunar,
        text: s.showText && s.text?.trim(),
      })[part],
  )

export function readCalendarSettings(value: unknown): CalendarSettings {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const order = Array.isArray(v.order) ? v.order.filter((k): k is ClockPart => clockParts.includes(k)) : []
  const settings: CalendarSettings = {
    ...readSharedCalendarSettings(value),
    order: [...new Set([...order, ...clockParts])],
    showTime: v.showTime !== false,
    clockLunar: v.clockLunar === true,
    showText: v.showText === true,
    text: typeof v.text === 'string' ? [...v.text.replace(/[\r\n\t]/g, ' ')].slice(0, 20).join('') : '',
    dateFormat: v.dateFormat === 'numeric' || v.dateFormat === 'iso' ? v.dateFormat : 'short',
    hover: v.hover === true,
    shortcut: typeof v.shortcut === 'string' ? v.shortcut : '',
    showTasks: v.showTasks !== false,
    size: v.size === 'compact' || v.size === 'large' ? v.size : 'standard',
    appearance: v.appearance === 'dark' || v.appearance === 'light' || v.appearance === 'system' ? v.appearance : 'app',
    font: v.font === -1 || v.font === 1 ? v.font : 0,
    weekend: typeof v.weekend === 'string' && /^#[\da-f]{6}$/i.test(v.weekend) ? v.weekend : '',
    hideFooter: v.hideFooter === true,
    animate: v.animate !== false,
    remindStart: v.remindStart === true,
    remindEnd: v.remindEnd === true,
    remindWork: v.remindWork === true,
    reminderTime:
      typeof v.reminderTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.reminderTime) ? v.reminderTime : '20:00',
    advance: v.advance === 2 || v.advance === 3 ? v.advance : 1,
    sound: v.sound !== false,
  }
  if (!visibleParts(settings).length) settings.showTime = true
  return settings
}
