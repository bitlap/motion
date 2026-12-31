import { useState, useId, useRef, type CSSProperties } from 'react'
import { ChevronUp, ChevronDown, GripVertical, RotateCcw } from 'lucide-react'
import { useLocale, useTranslation, type Locale } from '../i18n'
import { notificationError, replaceNotifications, requestNotifications } from '../../platform/desktop/notifications'
import { Shortcut } from './Shortcut'
import {
  calendarOptions,
  clockParts,
  holidayRegions,
  visibleParts,
  type CalendarSettings,
  type ClockPart,
  type HolidayRegion,
} from './calendar-settings'
import { lunarDate } from './calendar-labels'
import { dateId, hasSchedule } from './holiday-schedules'
import { CalendarMonth, useClock } from './Calendar'

const tabs = ['时钟', '月历', '外观', '提醒通知'] as const
const labels = { date: '显示日期', weekday: '显示星期', time: '显示时间', lunar: '菜单栏农历', text: '自定义文字' }
const fields = {
  date: 'showDate',
  weekday: 'showWeekday',
  time: 'showTime',
  lunar: 'clockLunar',
  text: 'showText',
} as const
const alerts = { remindStart: '节假日提醒', remindWork: '调休上班提醒', remindEnd: '假期结束提醒' } as const
const months = ['mondayFirst', 'showLunar', 'showWeeks', 'showSolarTerms', 'showHolidays'] as const

function ClockPreview({ settings: s, locale }: { settings: CalendarSettings; locale: Locale }) {
  const now = useClock(!!s.showSeconds)
  const parts = {
    date:
      s.dateFormat === 'iso'
        ? dateId(now)
        : s.dateFormat === 'numeric'
          ? dateId(now).slice(5).replace('-', '/')
          : now.toLocaleDateString(locale, { month: 'short', day: 'numeric' }),
    weekday: now.toLocaleDateString(locale, { weekday: 'short' }),
    lunar: lunarDate(now)?.full,
    time: now.toLocaleTimeString(locale, {
      hourCycle: s.twelveHour ? 'h12' : 'h23',
      hour: s.twelveHour ? 'numeric' : '2-digit',
      minute: '2-digit',
      second: s.showSeconds ? '2-digit' : undefined,
    }),
    text: s.text?.trim(),
  }
  return (
    <div className="calendar-clock-preview">
      <strong>
        {visibleParts(s)
          .map((part) => parts[part])
          .join(' ')}
      </strong>
    </div>
  )
}

export function CalendarPreferences({
  settings: s,
  change,
  enabled = true,
}: {
  settings: CalendarSettings
  change: (settings: CalendarSettings) => void
  enabled?: boolean
}) {
  const t = useTranslation(),
    locale = useLocale()
  const id = useId()
  const [tab, setTab] = useState(0)
  const [previewDay, setPreviewDay] = useState(() => dateId(new Date()))
  function pane(index: number) {
    return {
      id: id + '-panel-' + index,
      role: 'tabpanel',
      'aria-labelledby': id + '-tab-' + index,
      hidden: index !== tab,
    }
  }
  const [error, report] = useState('')
  const [asking, setAsking] = useState(false)
  const [sent, setSent] = useState(false)
  const [draft, write] = useState<string>()
  const [drag, setDrag] = useState<ClockPart>()
  const moving = useRef<ClockPart>(undefined)
  const order = s.order ?? [...clockParts]
  function patch(value: CalendarSettings) {
    const next = { ...s, ...value }
    if (!visibleParts(next).length) next.showTime = true
    change(next)
  }
  function move(part: ClockPart, index: number) {
    const next = order.filter((p) => p !== part)
    next.splice(index, 0, part)
    patch({ order: next })
  }
  async function authorize(key?: keyof typeof alerts) {
    if (asking) return
    setAsking(true)
    report('')
    setSent(false)
    try {
      await requestNotifications()
      if (key) patch({ [key]: true })
      else {
        const now = new Date()
        await replaceNotifications('preview', [
          {
            id: 'test',
            title: t('日历提醒'),
            body: t('这是一条测试通知') + ' · ' + previewDay,
            target: previewDay,
            at: now,
            sound: s.sound !== false,
            test: true,
          },
        ])
        setSent(true)
      }
    } catch (reason) {
      report(notificationError(reason))
    } finally {
      setAsking(false)
    }
  }
  const toggle = (label: string, key: keyof CalendarSettings, initial = false, disabled = false) => (
    <label key={key} className="extension-option">
      <span>{t(label)}</span>
      <input
        type="checkbox"
        role="switch"
        disabled={disabled}
        checked={Boolean(s[key] ?? initial)}
        onChange={(e) => patch({ [key]: e.currentTarget.checked })}
      />
    </label>
  )
  function select(key: keyof CalendarSettings, label: string, values: Record<string, string>, fallback: string) {
    return (
      <label className="extension-option calendar-select">
        <span>{t(label)}</span>
        <select
          value={String(s[key] ?? fallback)}
          onChange={(e) =>
            patch({ [key]: key === 'advance' || key === 'font' ? Number(e.target.value) : e.target.value })
          }
        >
          {Object.entries(values).map(([id, name]) => (
            <option key={id} value={id}>
              {t(name)}
            </option>
          ))}
        </select>
      </label>
    )
  }
  const preview = { ...s, text: draft ?? s.text }
  const visible = visibleParts(preview)
  const reminder = !!(s.remindStart || s.remindEnd || s.remindWork)
  return (
    <div className="calendar-preferences">
      <div className="calendar-controls">
        <div className="calendar-tabs" role="tablist" aria-label={t('日历设置')}>
          {tabs.map((label, index) => (
            <button
              key={label}
              type="button"
              role="tab"
              id={id + '-tab-' + index}
              aria-selected={index === tab}
              aria-controls={id + '-panel-' + index}
              tabIndex={index === tab ? 0 : -1}
              onClick={() => setTab(index)}
              onKeyDown={(event) => {
                const next = {
                  ArrowLeft: (index + tabs.length - 1) % tabs.length,
                  ArrowRight: (index + 1) % tabs.length,
                  Home: 0,
                  End: tabs.length - 1,
                }[event.key]
                if (next === undefined) return
                event.preventDefault()
                setTab(next)
                event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
              }}
            >
              {label === '提醒通知' && locale === 'zh-CN' ? '提醒' : t(label)}
            </button>
          ))}
        </div>
        <div {...pane(0)} className="extension-options">
          {order.map((part, index) => (
            <div
              key={part}
              className="clock-part"
              data-drag={drag === part || undefined}
              onDragOver={(e) => {
                if (moving.current) {
                  e.preventDefault()
                  setDrag(part)
                }
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (moving.current) move(moving.current, index)
                setDrag(undefined)
              }}
            >
              <span
                className="clock-grip"
                draggable
                title={t('拖动排序')}
                onDragStart={(e) => {
                  moving.current = part
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', part)
                }}
                onDragEnd={() => {
                  moving.current = undefined
                  setDrag(undefined)
                }}
              >
                <GripVertical size={14} />
              </span>
              {toggle(labels[part], fields[part], part === 'time', visible.length === 1 && visible[0] === part)}
              <div className="clock-reorder">
                <button
                  type="button"
                  aria-label={t('上移')}
                  disabled={index === 0}
                  onClick={() => move(part, index - 1)}
                >
                  <ChevronUp size={13} />
                </button>
                <button
                  type="button"
                  aria-label={t('下移')}
                  disabled={index === order.length - 1}
                  onClick={() => move(part, index + 1)}
                >
                  <ChevronDown size={13} />
                </button>
              </div>
            </div>
          ))}
          {s.showText && (
            <input
              className="clock-custom"
              value={draft ?? s.text ?? ''}
              placeholder={t('自定义文字')}
              maxLength={20}
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
              }}
              onBlur={() => {
                if (draft !== undefined) {
                  patch({ text: draft })
                  write(undefined)
                }
              }}
            />
          )}
          {s.showDate &&
            select('dateFormat', '日期格式', { short: '12月30日', numeric: '12/30', iso: '2026-12-30' }, 'short')}
          {s.showTime !== false && (
            <>
              {toggle(calendarOptions.showSeconds, 'showSeconds')}
              {toggle(calendarOptions.twelveHour, 'twelveHour')}
            </>
          )}
          {toggle('悬停展开月历', 'hover')}
          <div className="extension-option">
            <span>{t('全局快捷键')}</span>
            <Shortcut shortcut={s.shortcut ?? ''} save={(shortcut) => patch({ shortcut })} />
          </div>
        </div>
        <div {...pane(1)} className="extension-options">
          {months.map((k) => toggle(calendarOptions[k], k, k === 'showHolidays' || k === 'showSolarTerms'))}
          <label className="extension-option calendar-region holiday-region">
            <span>{t('假期地区')}</span>
            <select
              value={s.holidayRegion || 'CN'}
              disabled={s.showHolidays === false && !reminder}
              onChange={(e) => patch({ holidayRegion: e.target.value as HolidayRegion })}
            >
              {Object.entries(holidayRegions).map(([id, name]) => (
                <option key={id} value={id}>
                  {t(name)}
                </option>
              ))}
            </select>
          </label>
          {toggle('显示当前空间待办', 'showTasks', true)}
        </div>
        <div {...pane(2)} className="extension-options">
          {select('size', '面板大小', { compact: '紧凑', standard: '标准', large: '宽松' }, 'standard')}
          {select('appearance', '主题', { app: '跟随 Motion', system: '跟随系统', light: '浅色', dark: '深色' }, 'app')}
          {select('font', '字号', { '-1': '小', '0': '标准', '1': '大' }, '0')}
          <div className="extension-option">
            <span>{t('周末颜色')}</span>
            <div className="calendar-color">
              {s.weekend && (
                <button className="icon-button" title={t('恢复默认')} onClick={() => patch({ weekend: '' })}>
                  <RotateCcw size={13} />
                </button>
              )}
              <input
                type="color"
                aria-label={t('周末颜色')}
                value={s.weekend || '#8892a8'}
                onChange={(e) => patch({ weekend: e.target.value })}
              />
            </div>
          </div>
          {toggle('隐藏底栏', 'hideFooter')}
          {toggle('面板动画', 'animate', true)}
        </div>
        <div {...pane(3)} className="extension-options calendar-alerts">
          <fieldset disabled={asking} className="extension-options">
            {(Object.keys(alerts) as (keyof typeof alerts)[]).map((key) => (
              <label className="extension-option" key={key}>
                <span>{t(alerts[key])}</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={!!s[key]}
                  onChange={(e) => (e.target.checked ? void authorize(key) : patch({ [key]: false }))}
                />
              </label>
            ))}
            {reminder && (
              <>
                {select('advance', '提前提醒', { '1': '前一天', '2': '提前两天', '3': '提前三天' }, '1')}
                <label className="extension-option">
                  {t('提醒时间')}
                  <input
                    type="time"
                    value={s.reminderTime ?? '20:00'}
                    onChange={(e) => {
                      if (e.target.value) patch({ reminderTime: e.target.value })
                    }}
                  />
                </label>
                {toggle('通知声音', 'sound', true)}
                {!enabled && <p>{t('启用日历后开始提醒')}</p>}
                {enabled && !hasSchedule(s.holidayRegion ?? 'CN', new Date().getFullYear()) && (
                  <p>{t('提醒将在假期公告更新后安排')}</p>
                )}
              </>
            )}
            <button className="soft-button" onClick={() => void authorize()}>
              {t('发送测试通知')}
            </button>
            {error ? (
              <p className="form-error" role="alert">
                {t(error)}
              </p>
            ) : (
              sent && <p role="status">{t('已安排测试通知')}</p>
            )}
          </fieldset>
        </div>
      </div>
      <section
        className="calendar-preview"
        aria-label={t('日历预览')}
        data-theme={
          s.appearance === 'system'
            ? matchMedia('(prefers-color-scheme: dark)').matches
              ? 'dark'
              : 'light'
            : s.appearance === 'app'
              ? undefined
              : s.appearance
        }
        style={
          { '--preview-size': s.size === 'large' ? '360px' : s.size === 'compact' ? '288px' : '320px' } as CSSProperties
        }
      >
        <ClockPreview settings={preview} locale={locale} />
        <CalendarMonth locale={locale} settings={s} onDateChange={setPreviewDay} />
      </section>
    </div>
  )
}
