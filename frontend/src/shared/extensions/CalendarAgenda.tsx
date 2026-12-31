import { useState, type FormEvent } from 'react'
import { Circle, Repeat2, Plus, X, CornerDownLeft } from 'lucide-react'
import { message, type Locale } from '../i18n/locale'
import type { AgendaTask, DayAction } from './calendar-workspace'

export function CalendarAgenda({
  date,
  items,
  locale,
  action,
  adding,
  setAdding,
  error,
}: {
  date: string
  items: AgendaTask[]
  locale: Locale
  action: (a: DayAction) => void
  adding: boolean
  setAdding: (add: boolean) => void
  error: boolean
}) {
  const t = (s: string) => message(locale, s, [])
  const [text, write] = useState('')
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!text.trim()) return
    action({ kind: 'new', date, text, time: String(new FormData(e.currentTarget).get('time') || '') })
    write('')
    setAdding(false)
  }
  if (!items.length && !adding && !error) return null
  return (
    <section className="calendar-agenda">
      <header>
        <strong>
          {t('待办')} · {items.length}
        </strong>
        <button
          type="button"
          className="icon-button"
          aria-label={t(adding ? '取消' : '新增待办')}
          onClick={() => setAdding(!adding)}
        >
          {adding ? <X size={14} /> : <Plus size={15} />}
        </button>
      </header>
      {adding && (
        <form onSubmit={submit}>
          <input
            autoFocus
            value={text}
            placeholder={t('新增待办')}
            maxLength={300}
            onChange={(e) => write(e.target.value)}
          />
          <input type="time" name="time" aria-label={t('时间')} />
          <button className="icon-button" disabled={!text.trim()} aria-label={t('添加')}>
            <CornerDownLeft size={14} />
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="form-error">
          {t('无法保存，请重试')}
        </p>
      )}
      <div className="agenda-list">
        {items.map((item) => (
          <div key={item.id}>
            <button
              type="button"
              className="icon-button"
              aria-label={t('标记完成')}
              onClick={() => action({ kind: 'done', date, id: item.id })}
            >
              <Circle size={14} color={item.important ? 'var(--text-orange)' : 'currentColor'} />
            </button>
            <button type="button" title={item.title} onClick={() => action({ kind: 'open', date, id: item.id })}>
              {item.time && <time>{item.time}</time>}
              <span>{item.title || t('无标题')}</span>
              {item.repeat && <Repeat2 size={13} />}
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}
