import { useState } from 'react'
import { useTranslation } from '../../i18n'
import { kinds, timeRange, type Filter } from './history'

const key = 'motion.clipboard.recent-queries'
function recent(): string[] {
  try {
    const values = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(values) ? values.filter((s) => typeof s === 'string').slice(0, 6) : []
  } catch {
    return []
  }
}
export function remember(query?: string) {
  const value = query?.trim()
  if (!value || value.length > 140) return
  try {
    localStorage.setItem(key, JSON.stringify([value, ...recent().filter((s) => s !== value)].slice(0, 6)))
  } catch {}
}
export function FilterPanel({
  filter,
  sources,
  change,
  close,
}: {
  filter: Filter
  sources: string[]
  change: (f: Filter) => void
  close: () => void
}) {
  const t = useTranslation()
  const [queries, set] = useState(recent)
  const day = (timestamp?: number) =>
    timestamp ? new Date(timestamp - new Date(timestamp).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : ''
  const parse = (v: string, offset = 0) => {
    if (!v) return undefined
    const date = new Date(v + 'T00:00:00')
    return date.setDate(date.getDate() + offset)
  }
  return (
    <div className="clip-filter-panel">
      <label>
        {t('来源')}
        <select value={filter.source ?? ''} onChange={(e) => change({ source: e.target.value })}>
          <option value="">{t('全部应用')}</option>
          {sources.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <label>
        {t('内容类型')}
        <select value={filter.kind ?? ''} onChange={(e) => change({ kind: e.target.value })}>
          <option value="">{t('全部类型')}</option>
          {Object.entries(kinds).map(([k, v]) => (
            <option key={k} value={k}>
              {t(v)}
            </option>
          ))}
        </select>
      </label>
      <div>
        {[0, 1, -1, 7, 30].map((d) => {
          const period = timeRange(d)
          return (
            <button
              key={d}
              aria-pressed={period.since === filter.since && period.until === filter.until}
              onClick={() => change({ since: undefined, until: undefined, ...period })}
            >
              {d === 0 ? t('全部时间') : d === 1 ? t('今天') : d === -1 ? t('昨天') : t('近 {0} 天', d)}
            </button>
          )
        })}
      </div>
      <div>
        <input
          aria-label={t('开始日期')}
          type="date"
          value={day(filter.since)}
          onChange={(e) => change({ since: parse(e.target.value) })}
        />
        –{' '}
        <input
          aria-label={t('结束日期')}
          type="date"
          value={day(filter.until && filter.until - 1)}
          onChange={(e) => change({ until: parse(e.target.value, 1) })}
        />
      </div>
      <div>
        <label>
          <input type="checkbox" checked={!!filter.favorite} onChange={(e) => change({ favorite: e.target.checked })} />
          {t('仅收藏')}
        </label>
        <button
          onClick={() => {
            change({ favorite: false, kind: '', source: '', query: '', since: undefined, until: undefined, group: '' })
            close()
          }}
        >
          {t('重置')}
        </button>
      </div>
      {!!queries.length && (
        <>
          <div>
            {t('最近搜索')}
            <button
              onClick={() => {
                localStorage.removeItem(key)
                set([])
              }}
            >
              {t('清空')}
            </button>
          </div>
          {queries.map((q) => (
            <button
              key={q}
              onClick={() => {
                change({ query: q })
                close()
              }}
            >
              {q}
            </button>
          ))}
        </>
      )}
    </div>
  )
}
