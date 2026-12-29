import { useState } from 'react'
import { Repeat2 } from 'lucide-react'
import { dateKey, type TaskData, type TaskRepeat } from '../data/model'
import { useTranslation } from '../i18n'
import { nextDue } from './repeat'

const presets = { day: '每天', weekday: '工作日（周一至周五）', week: '每周', month: '每月', year: '每年' } as const
const units = { day: '天', week: '周', month: '月', year: '年' } as const
const days = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

export function RepeatField({ data, update }: { data: TaskData; update: (patch: TaskData) => void }) {
  const t = useTranslation()
  const { repeat, due } = data
  const [custom, setCustom] = useState(false)
  const editing = repeat && (custom || repeat.interval > 1 || !!repeat.weekdays || !!repeat.until)
  const next = repeat && due && nextDue(due, repeat)
  const selected = repeat?.weekdays ?? [due ? new Date(due).getUTCDay() || 7 : 1]

  function choose(value: string) {
    setCustom(value === 'custom')
    if (!value) return update({ repeat: undefined })
    const rule: TaskRepeat = value === 'custom'
      ? (repeat && repeat.unit !== 'weekday' ? repeat : { unit: 'week', interval: 2 })
      : { unit: value as TaskRepeat['unit'], interval: 1 }
    update({ repeat: rule, due: due || dateKey(new Date()) })
  }

  return <>
    <label>
      {t('重复')}
      <select aria-label={t('重复')} value={editing ? 'custom' : repeat?.unit ?? ''} onChange={e => choose(e.target.value)}>
        <option value="">{t('不重复')}</option>
        {Object.entries(presets).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
        <option value="custom">{t('自定义')}</option>
      </select>
    </label>
    {editing && <div className="task-repeat-options">
      <div>
        {t('每隔')}
        <input type="number" min={1} max={999} aria-label={t('重复间隔')}
          defaultValue={repeat.interval} onChange={e => {
            const interval = e.target.valueAsNumber
            if (Number.isInteger(interval) && interval >= 1 && interval <= 999) update({ repeat: { ...repeat, interval } })
          }} onBlur={e => {
            const interval = Math.max(1, Math.min(999, Math.trunc(Number(e.target.value))))
            e.target.value = String(interval)
            if (interval !== repeat.interval) update({ repeat: { ...repeat, interval } })
          }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
        <select aria-label={t('重复单位')} value={repeat.unit} onChange={e => update({ repeat: {
          unit: e.target.value as keyof typeof units, interval: repeat.interval, until: repeat.until,
        } })}>
          {Object.entries(units).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
        </select>
      </div>
      {repeat.unit === 'week' && <div className="task-repeat-days">
        {days.map((day, i) => {
          const n = i + 1
          const active = selected.includes(n)
          return <button key={day} aria-pressed={active} onClick={() => {
            const weekdays = active ? selected.filter(d => d !== n) : [...selected, n].sort()
            if (weekdays.length) update({ repeat: { ...repeat, weekdays } })
          }}>{t(day)}</button>
        })}
      </div>}
      <label>{t('结束日期')}<input type="date" min={due} max="9999-12-31" value={repeat.until ?? ''}
        onChange={e => {
          if (!e.target.value || e.target.validity.valid) update({ repeat: { ...repeat, until: e.target.value || undefined } })
        }} /></label>
    </div>}
    {repeat && <small className="task-repeat-next">
      <Repeat2 size={13} />{next ? t('下一次 {0}', next) : t('本次为最后一次')}
    </small>}
  </>
}
