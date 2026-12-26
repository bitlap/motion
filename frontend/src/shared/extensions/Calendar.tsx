import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight, SlidersHorizontal } from 'lucide-react'
import { useLocale, useTranslation, type Locale } from '../i18n'
import { message } from '../i18n/locale'
import { addCalendarDays, calendarDateKey, calendarWeeks, isoWeek, shiftCalendarMonth } from './calendar-dates'
import { invoke } from '@tauri-apps/api/core'
import { isMacDesktop } from '../../platform/runtime'
import { dayInfo } from './calendar-labels'
import { loadSchedules, schedule, updateSchedules } from './holiday-schedules'
import { calendarOptions, holidayRegions, type HolidayRegion, type CalendarSettings } from './calendar-settings'

const groups = [
  { title: '菜单栏时钟', options: ['showDate', 'showWeekday', 'showSeconds', 'twelveHour'] },
  { title: '月历', options: ['mondayFirst', 'showLunar', 'showWeeks', 'showSolarTerms', 'showHolidays'] },
] as const

export function CalendarPreferences({ settings, change }: {
  settings: CalendarSettings; change: (settings: CalendarSettings) => void
}) {
  const t = useTranslation()
  const locale = useLocale()
  return <div className="calendar-preferences">
    <div>
      {groups.map(({ title, options }) => <fieldset key={title} className="extension-options">
        <legend>{t(title)}</legend>
        {options.map(option => <label key={option} className="extension-option">
          <span>{t(calendarOptions[option])}</span>
          <input type="checkbox" role="switch" checked={settings[option] ?? (option === 'showHolidays' || option === 'showSolarTerms')}
            onChange={event => change({ ...settings, [option]: event.currentTarget.checked })} />
        </label>)}
      </fieldset>)}
      <label className="extension-option calendar-region">
        <span>{t('假期地区')}</span>
        <select value={settings.holidayRegion || 'CN'} disabled={settings.showHolidays === false}
          onChange={event => change({ ...settings, holidayRegion: event.currentTarget.value as HolidayRegion })}>
          {Object.entries(holidayRegions).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select>
      </label>
    </div>
    <section className="calendar-preview" aria-label={t('日历预览')}>
      <ClockPreview settings={settings} locale={locale} />
      <CalendarMonth locale={locale} settings={settings} />
    </section>
  </div>
}

function ClockPreview({ settings, locale }: { settings: CalendarSettings; locale: Locale }) {
  const now = useClock(!!settings.showSeconds)
  const date = settings.showDate || settings.showWeekday ? now.toLocaleDateString(locale, {
    month: settings.showDate ? 'short' : undefined, day: settings.showDate ? 'numeric' : undefined,
    weekday: settings.showWeekday ? 'short' : undefined,
  }) : ''
  const time = now.toLocaleTimeString(locale, {
    hourCycle: settings.twelveHour ? 'h12' : 'h23', hour: settings.twelveHour ? 'numeric' : '2-digit',
    minute: '2-digit', second: settings.showSeconds ? '2-digit' : undefined,
  })
  return <div className="calendar-clock-preview"><span>{date}</span><strong>{time}</strong></div>
}

function useClock(seconds: boolean) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let timer: number
    const period = seconds ? 1000 : 60000
    function tick() {
      window.clearTimeout(timer)
      const time = new Date()
      setNow(time)
      if (!document.hidden) timer = window.setTimeout(tick, period - time.getTime() % period)
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [seconds])
  return now
}

export function CalendarMonth({ locale, settings, openSettings }: {
  locale: Locale; settings: CalendarSettings; openSettings?: () => void
}) {
  const t = (source: string, ...values: (string | number)[]) => message(locale, source, values)
  const today = useClock(false)
  const [selected, setSelected] = useState(today)
  const activeDay = useRef<HTMLButtonElement>(null)
  const focusDay = useRef(!!openSettings)
  const month = selected.getFullYear() * 12 + selected.getMonth()
  const previousMonth = useRef(month)
  const selectedKey = calendarDateKey(selected)
  const todayKey = calendarDateKey(today)
  const weekStart = settings.mondayFirst ? 1 : 0
  const weeks = calendarWeeks(selected, weekStart)
  const region = settings.holidayRegion || 'CN'
  const year = selected.getFullYear()
  const [revision, setRevision] = useState(0)
  const days = useMemo(() => schedule(region, year), [region, year, revision])
  useEffect(() => {
    if (!isMacDesktop || settings.showHolidays === false) return
    let active = true
    void loadSchedules(region, year)
      .then(changed => { if (active && changed) setRevision(n => n + 1) })
    return () => { active = false }
  }, [region, settings.showHolidays, year])
  useEffect(() => {
    if (!isMacDesktop || settings.showHolidays === false) return
    let active = true
    void updateSchedules(region, new Date(), year => invoke('fetch_macos_holidays', { region, year }))
      .then(changed => { if (active && changed) setRevision(n => n + 1) })
    return () => { active = false }
  }, [region, settings.showHolidays, todayKey])
  const title = useMemo(() => new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }), [locale])
  const longDate = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'full' }), [locale])
  const weekday = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'short' }), [locale])
  const lunar = useMemo(() => new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }), [])
  useLayoutEffect(() => {
    previousMonth.current = month
    if (focusDay.current) activeDay.current?.focus({ preventScroll: true })
    focusDay.current = false
  }, [selectedKey, month])

  function moveDay(event: KeyboardEvent<HTMLButtonElement>, date: Date) {
    const days = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
    let target: Date
    if (days) target = addCalendarDays(date, days)
    else if (event.key === 'PageUp' || event.key === 'PageDown') target = shiftCalendarMonth(date, event.key === 'PageUp' ? -1 : 1)
    else if (event.key === 'Home' || event.key === 'End') {
      const column = (date.getDay() - weekStart + 7) % 7
      target = addCalendarDays(date, (event.key === 'Home' ? 0 : 6) - column)
    } else return
    event.preventDefault()
    if (calendarDateKey(target) === selectedKey) return
    focusDay.current = true
    setSelected(target)
  }

  return <section className="calendar-panel" lang={locale} aria-label={t('日历')}>
    <header className="calendar-heading">
      <button type="button" className="icon-button" aria-label={t('上个月')} onClick={() => setSelected(date => shiftCalendarMonth(date, -1))}><ChevronLeft size={17} /></button>
      <h2 aria-live="polite">{title.format(selected)}</h2>
      <button type="button" className="icon-button" aria-label={t('下个月')} onClick={() => setSelected(date => shiftCalendarMonth(date, 1))}><ChevronRight size={17} /></button>
    </header>
    <table className="calendar-month" aria-label={title.format(selected)}>
      <thead><tr>
        {settings.showWeeks && <th className="calendar-week-number" scope="col" title={t('ISO 周数')}>#</th>}
        {weeks[0].map(date => <th key={date.getDay()} scope="col">{weekday.format(date)}</th>)}
      </tr></thead>
      <tbody key={month} data-direction={month < previousMonth.current ? 'back' : 'forward'}>{weeks.map((week, row) => {
        // ISO 周以周一开始。周日作为首列时，行号按同一行的周一计算。
        const number = isoWeek(week[weekStart === 1 ? 0 : 1])
        return <tr key={calendarDateKey(week[0])}>
          {settings.showWeeks && <th className="calendar-week-number" scope="row">{number}</th>}
          {week.map((date, col) => {
            const key = calendarDateKey(date)
            const active = key === selectedKey
            const info = dayInfo(date, settings, days, lunar, locale, t)
            const fullDate = info.lunarText ? t('{0}，农历 {1}', longDate.format(date), info.lunarText) : longDate.format(date)
            return <td key={key} data-tip-side={col < 3 ? 'left' : col > 3 ? 'right' : 'center'}
              data-tip-above={row >= 3 || undefined}>
              <button type="button" className="calendar-day" ref={active ? activeDay : undefined} tabIndex={active ? 0 : -1}
                aria-label={[fullDate, info.headline, info.detail].filter(Boolean).join(' · ')}
                data-mark={info.mark || undefined}
                data-badge={info.mark === 'work' ? t('班') : info.mark === 'off' ? t('休') : undefined}
                aria-current={key === todayKey ? 'date' : undefined} aria-pressed={active}
                data-other-month={date.getMonth() !== selected.getMonth() || undefined}
                onKeyDown={event => moveDay(event, date)} onClick={() => {
                  focusDay.current = !active
                  setSelected(date)
                }}>
                <span>{date.getDate()}</span>
                {info.label && <span className={settings.showLunar ? 'calendar-label calendar-lunar' : 'calendar-label'}
                  data-kind={info.kind || undefined}>{info.label}</span>}
              </button>
              {info.headline && <span role="tooltip" className="calendar-tip">
                <strong>{info.headline}</strong>
                {info.detail && <span>{info.detail}</span>}
              </span>}
            </td>
          })}
        </tr>
      })}</tbody>
    </table>
    <footer className="calendar-footer">
      {openSettings && <button type="button" className="icon-button" aria-label={t('日历设置')} title={t('日历设置')} onClick={openSettings}><SlidersHorizontal size={15} /></button>}
      <span>{longDate.format(selected)}</span>
      <button type="button" className="calendar-today" onClick={() => setSelected(today)}>{t('回到今天')}</button>
    </footer>
  </section>
}
