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
export type CalendarSettings = Partial<Record<keyof typeof calendarOptions, boolean>> & { holidayRegion?: HolidayRegion }

export function readCalendarSettings(value: unknown): CalendarSettings {
  const saved = value && typeof value === 'object' ? value : {}
  const region = Reflect.get(saved, 'holidayRegion')
  return {
    ...Object.fromEntries(Object.keys(calendarOptions).map(key => [key, Reflect.get(saved, key) === true])),
    showHolidays: Reflect.get(saved, 'showHolidays') !== false,
    showSolarTerms: Reflect.get(saved, 'showSolarTerms') !== false,
    holidayRegion: typeof region === 'string' && Object.hasOwn(holidayRegions, region) ? region as HolidayRegion : 'CN',
  }
}
