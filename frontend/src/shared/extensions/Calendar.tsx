import {
  useCallback,
  type CSSProperties,
  type WheelEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { CalendarCheck, Pin, PinOff, Plus, X, ChevronLeft, ChevronRight, SlidersHorizontal } from 'lucide-react'
import type { Locale } from '../i18n'
import { message } from '../i18n/locale'
import { addCalendarDays, calendarDateKey, calendarWeeks, isoWeek, shiftCalendarMonth } from './calendar-dates'
import { invoke } from '@tauri-apps/api/core'
import { isMacDesktop } from '../../platform/runtime'
import { dayInfo } from './calendar-labels'
import { dateId, hasSchedule, loadSchedules, schedule, updateSchedules } from './holiday-schedules'
import { nextHoliday } from './calendar-reminders'
import { CalendarAgenda } from './CalendarAgenda'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import type { Agenda, AgendaTask, DayAction } from './calendar-workspace'
import type { CalendarSettings } from './calendar-settings'
export { CalendarPreferences } from './CalendarPreferences'

export function useClock(seconds: boolean) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let timer: number
    const period = seconds ? 1000 : 60000
    function tick() {
      window.clearTimeout(timer)
      const time = new Date()
      setNow(time)
      if (!document.hidden) timer = window.setTimeout(tick, period - (time.getTime() % period))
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

export function CalendarMonth({
  locale,
  settings,
  openSettings,
  onDateChange,
  panel,
}: {
  locale: Locale
  settings: CalendarSettings
  openSettings?: () => void
  onDateChange?: (date: string) => void
  panel?: { number: number; space: string; date?: string; hover: boolean; readOnly?: boolean }
}) {
  const t = (source: string, ...values: (string | number)[]) => message(locale, source, values)
  const today = useClock(false)
  const [selected, setSelected] = useState(() => (panel?.date ? new Date(panel.date + 'T12:00:00') : today))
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
    void loadSchedules(region, year).then((changed) => {
      if (active && changed) setRevision((n) => n + 1)
    })
    return () => {
      active = false
    }
  }, [region, settings.showHolidays, year])
  useEffect(() => {
    if (!isMacDesktop || settings.showHolidays === false) return
    let active = true
    void updateSchedules(region, new Date(), (year) => invoke('fetch_macos_holidays', { region, year })).then(
      (changed) => {
        if (active && changed) setRevision((n) => n + 1)
      },
    )
    return () => {
      active = false
    }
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
    else if (event.key === 'PageUp' || event.key === 'PageDown')
      target = shiftCalendarMonth(date, event.key === 'PageUp' ? -1 : 1)
    else if (event.key === 'Home' || event.key === 'End') {
      const column = (date.getDay() - weekStart + 7) % 7
      target = addCalendarDays(date, (event.key === 'Home' ? 0 : 6) - column)
    } else return
    event.preventDefault()
    if (calendarDateKey(target) === selectedKey) return
    focusDay.current = true
    choose(target)
  }

  const root = useRef<HTMLDivElement>(null)
  const [picker, pick] = useState(false)
  const [yearView, setYear] = useState(selected.getFullYear())
  const [menu, context] = useState<{ left: number; top: number }>()
  const [adding, setAdding] = useState(false)
  const [error, fail] = useState(false)
  const [pinned, pin] = useState(!!panel?.date)
  const hovering = useRef(!!panel?.hover)
  const [tasks, receive] = useState<AgendaTask[]>([])
  const [copied, copy] = useState(false)
  const day = dateId(selected)
  useEffect(() => {
    onDateChange?.(day)
  }, [day, onDateChange])
  const start = dateId(weeks[0][0]),
    end = dateId(weeks[5][6])
  const number = panel?.number,
    space = panel?.space
  const grouped = useMemo(() => {
    const map = new Map<string, AgendaTask[]>()
    for (const task of tasks) {
      const group = map.get(task.date) ?? []
      group.push(task)
      map.set(task.date, group)
    }
    return map
  }, [tasks])
  const extra = settings.font ?? 0
  const height =
    (settings.showLunar || settings.showHolidays !== false || settings.showSolarTerms !== false ? 312 : 274) +
    (settings.size === 'large' ? 36 : settings.size === 'compact' ? -10 : 0) +
    extra * 10 -
    (settings.hideFooter ? 30 : 0)
  const layout = useCallback(
    (fixed?: boolean) => {
      if (number !== undefined && root.current) {
        void invoke('calendar_layout', {
          number,
          height: Math.ceil(root.current.getBoundingClientRect().height),
          pinned: fixed,
        }).catch(console.error)
      }
    },
    [number],
  )
  function setPinned(next: boolean) {
    hovering.current = false
    pin(next)
    layout(next)
  }
  useLayoutEffect(() => {
    if (!root.current || number === undefined) return
    const observer = new ResizeObserver(() => layout())
    observer.observe(root.current)
    layout()
    return () => observer.disconnect()
  }, [number, layout])
  useEffect(() => {
    if (number === undefined) return
    let live = true
    const host = getCurrentWebviewWindow()
    const fixed = host.listen<number>('calendar-pinned', (event) => {
      if (event.payload === number && live) {
        hovering.current = false
        pin(true)
      }
    })
    const ready = host.listen<Agenda>('calendar-tasks', ({ payload }) => {
      if (!live || payload.number !== number || payload.space !== space) return
      if (payload.error) fail(true)
      else receive(payload.items)
    })
    void ready
      .then(() => {
        if (live && settings.showTasks !== false)
          return invoke('calendar_action', { action: { kind: 'range', number, space, start, end } })
      })
      .catch(() => fail(true))
    return () => {
      live = false
      void ready.then((stop) => stop())
      void fixed.then((stop) => stop())
    }
  }, [start, end, number, space, settings.showTasks])
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => copy(false), 1400)
    return () => clearTimeout(timer)
  }, [copied])
  function action(a: DayAction) {
    fail(false)
    void invoke('calendar_action', { action: { ...a, number, space } }).catch(() => fail(true))
  }
  function begin() {
    if (hovering.current) setPinned(true)
    setAdding(true)
    pick(false)
  }
  function step(offset: number) {
    context(undefined)
    pick(false)
    setAdding(false)
    setSelected((d) => shiftCalendarMonth(d, offset))
  }
  const wheel = useRef({ amount: 0, at: 0, moved: false })
  function scroll(e: WheelEvent<HTMLElement>) {
    if (e.ctrlKey || menu || picker || !panel) return
    const w = wheel.current
    if (e.timeStamp - w.at > 180) {
      w.amount = 0
      w.moved = false
    }
    w.at = e.timeStamp
    if (w.moved) return
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    w.amount += delta * (e.deltaMode ? 40 : 1)
    if (Math.abs(w.amount) >= 32) {
      step(Math.sign(w.amount))
      w.moved = true
    }
  }
  function choose(date: Date) {
    if (dateId(date) !== day) {
      setAdding(false)
      fail(false)
    }
    setSelected(date)
    context(undefined)
  }
  const next = useMemo(() => nextHoliday(days, today), [days, todayKey])
  const info =
    settings.showHolidays === false
      ? ''
      : !hasSchedule(region, year)
        ? t('本年度假期安排待更新')
        : next && selectedKey === todayKey
          ? next.distance === 1
            ? t('距{0}还有 1 天', t(next.name))
            : t('距{0}还有 {1} 天', t(next.name), next.distance)
          : ''
  const status = copied ? t('日期已复制') : info || longDate.format(selected)
  return (
    <div
      ref={root}
      className="calendar-content"
      data-motion={settings.animate === false ? 'off' : 'on'}
      style={
        {
          '--calendar-height': height + 'px',
          '--calendar-font': extra + 'px',
          '--weekend': settings.weekend || undefined,
        } as CSSProperties
      }
      onPointerDownCapture={(e) => {
        if (hovering.current && !(e.target as Element).closest('.calendar-pin')) setPinned(true)
        if (!(e.target as Element).closest('.calendar-context')) context(undefined)
        if (!(e.target as Element).closest('.calendar-picker,.calendar-title')) pick(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && (menu || picker || adding)) {
          e.stopPropagation()
          context(undefined)
          pick(false)
          setAdding(false)
        }
      }}
    >
      <section
        className="calendar-panel"
        lang={locale}
        aria-label={t('日历')}
        data-footer={!settings.hideFooter}
        onWheel={scroll}
      >
        <header className="calendar-heading">
          <button type="button" className="icon-button" aria-label={t('上个月')} onClick={() => step(-1)}>
            <ChevronLeft size={17} />
          </button>
          <h2 aria-live="polite">
            <button
              type="button"
              aria-expanded={picker}
              className="calendar-title"
              onClick={() => {
                setYear(year)
                pick(!picker)
              }}
            >
              {title.format(selected)}
            </button>
          </h2>
          <button type="button" className="icon-button" aria-label={t('下个月')} onClick={() => step(1)}>
            <ChevronRight size={17} />
          </button>
          {panel && (
            <div className="calendar-tools">
              {settings.hideFooter && (
                <button className="icon-button" title={t('回到今天')} onClick={() => choose(today)}>
                  <CalendarCheck size={14} />
                </button>
              )}
              {settings.showTasks !== false && (
                <button className="icon-button" title={t('新增待办')} onClick={begin}>
                  <Plus size={15} />
                </button>
              )}
              <button
                className="icon-button calendar-pin"
                title={t(pinned ? '取消固定' : '固定面板')}
                aria-pressed={pinned}
                onClick={() => setPinned(!pinned)}
              >
                {pinned ? <PinOff size={14} /> : <Pin size={14} />}
              </button>
              <button
                className="icon-button"
                title={t('关闭')}
                onClick={() => void invoke('close_macos_calendar', { openSettings: false })}
              >
                <X size={14} />
              </button>
            </div>
          )}
        </header>
        {picker && (
          <div className="calendar-picker">
            <div>
              <button className="icon-button" aria-label={t('上一年')} onClick={() => setYear((v) => v - 1)}>
                <ChevronLeft size={16} />
              </button>
              <input
                aria-label={t('年份')}
                type="number"
                min={1000}
                max={9999}
                value={yearView || ''}
                onChange={(e) => setYear(Number(e.target.value))}
              />
              <button className="icon-button" aria-label={t('下一年')} onClick={() => setYear((v) => v + 1)}>
                <ChevronRight size={16} />
              </button>
            </div>
            {Array.from({ length: 12 }, (_, index) => (
              <button
                type="button"
                key={index}
                disabled={!Number.isInteger(yearView) || yearView < 1000 || yearView > 9999}
                aria-pressed={yearView === year && index === selected.getMonth()}
                onClick={() => step(yearView * 12 + index - month)}
              >
                {new Date(2000, index, 1).toLocaleDateString(locale, { month: 'short' })}
              </button>
            ))}
          </div>
        )}
        <table className="calendar-month" aria-label={title.format(selected)}>
          <thead>
            <tr>
              {settings.showWeeks && (
                <th className="calendar-week-number" scope="col" title={t('ISO 周数')}>
                  #
                </th>
              )}
              {weeks[0].map((date) => (
                <th key={date.getDay()} scope="col">
                  {weekday.format(date)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody key={month} data-direction={month < previousMonth.current ? 'back' : 'forward'}>
            {weeks.map((week, row) => {
              // ISO 周以周一开始。周日作为首列时，行号按同一行的周一计算。
              const number = isoWeek(week[weekStart === 1 ? 0 : 1])
              return (
                <tr key={calendarDateKey(week[0])}>
                  {settings.showWeeks && (
                    <th className="calendar-week-number" scope="row">
                      {number}
                    </th>
                  )}
                  {week.map((date, col) => {
                    const key = calendarDateKey(date)
                    const active = key === selectedKey
                    const agenda = grouped.get(dateId(date))
                    const marks =
                      agenda &&
                      new Set(
                        agenda.map((item) => (item.date < dateId(today) ? 'late' : item.important ? 'high' : 'normal')),
                      )
                    const info = dayInfo(date, settings, days, lunar, locale, t)
                    const fullDate = info.lunarText
                      ? t('{0}，农历 {1}', longDate.format(date), info.lunarText)
                      : longDate.format(date)
                    return (
                      <td
                        key={key}
                        data-tip-side={col < 3 ? 'left' : col > 3 ? 'right' : 'center'}
                        data-tip-above={row >= 3 || undefined}
                      >
                        <button
                          type="button"
                          className="calendar-day"
                          ref={active ? activeDay : undefined}
                          tabIndex={active ? 0 : -1}
                          aria-label={[fullDate, info.headline, info.detail].filter(Boolean).join(' · ')}
                          data-weekend={((date.getDay() === 0 || date.getDay() === 6) && !info.mark) || undefined}
                          data-mark={info.mark || undefined}
                          data-badge={info.mark === 'work' ? t('班') : info.mark === 'off' ? t('休') : undefined}
                          aria-current={key === todayKey ? 'date' : undefined}
                          aria-pressed={active}
                          data-other-month={date.getMonth() !== selected.getMonth() || undefined}
                          onKeyDown={(event) => moveDay(event, date)}
                          onClick={() => {
                            focusDay.current = !active
                            choose(date)
                          }}
                          onContextMenu={(e) => {
                            if (!panel) return
                            e.preventDefault()
                            if (panel.readOnly) return
                            choose(date)
                            const rect = root.current!.getBoundingClientRect()
                            context({
                              left: Math.max(6, Math.min(e.clientX - rect.left, rect.width - 182)),
                              top: Math.max(6, Math.min(e.clientY - rect.top, rect.height - 122)),
                            })
                          }}
                        >
                          <span>{date.getDate()}</span>
                          {info.label && (
                            <span
                              className={settings.showLunar ? 'calendar-label calendar-lunar' : 'calendar-label'}
                              data-kind={info.kind || undefined}
                            >
                              {info.label}
                            </span>
                          )}
                          {marks && (
                            <span className="calendar-marks">
                              {[...marks].map((mark) => (
                                <i key={mark} data-type={mark} />
                              ))}
                            </span>
                          )}
                        </button>
                        {info.headline && (
                          <span role="tooltip" className="calendar-tip">
                            <strong>{info.headline}</strong>
                            {info.detail && <span>{info.detail}</span>}
                          </span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
        {!settings.hideFooter && (
          <footer className="calendar-footer">
            {openSettings && (
              <button
                type="button"
                className="icon-button"
                aria-label={t('日历设置')}
                title={t('日历设置')}
                onClick={openSettings}
              >
                <SlidersHorizontal size={15} />
              </button>
            )}
            <span title={status}>{status}</span>
            <button type="button" className="calendar-today" onClick={() => choose(today)}>
              {t('回到今天')}
            </button>
          </footer>
        )}
      </section>
      {panel && (
        <CalendarAgenda
          key={day}
          date={day}
          items={grouped.get(day) ?? []}
          locale={locale}
          action={action}
          adding={adding}
          setAdding={setAdding}
          error={error}
        />
      )}
      {menu && (
        <div role="menu" className="calendar-context" style={menu}>
          <button
            role="menuitem"
            onClick={async () => {
              context(undefined)
              try {
                await navigator.clipboard.writeText(day)
                copy(true)
              } catch {
                fail(true)
              }
            }}
          >
            {t('复制日期')} · {day}
          </button>
          {settings.showTasks !== false && (
            <button
              role="menuitem"
              onClick={() => {
                context(undefined)
                begin()
              }}
            >
              {t('新增待办')}
            </button>
          )}
          <button
            role="menuitem"
            onClick={() => {
              context(undefined)
              action({ kind: 'note', date: day })
            }}
          >
            {t('当天笔记')}
          </button>
        </div>
      )}
    </div>
  )
}
