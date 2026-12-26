import { useState } from 'react'
import { CalendarDays, Search } from 'lucide-react'
import { useTranslation } from '../i18n'
import { Modal } from '../ui/primitives'
import { isMacDesktop } from '../../platform/runtime'
import { CalendarPreferences } from './Calendar'
import { readCalendarSettings, type CalendarSettings } from './calendar-settings'
import './extensions.css'

// 扩展通过注册表声明可用平台和各自的设置。
const extensions = [{
  id: 'calendar',
  name: '日历',
  description: '在 macOS 菜单栏的 Motion 图标旁显示时间，点击时间打开月历。',
  available: isMacDesktop,
  Icon: CalendarDays,
  Settings: ({ preferences, change }: PreferencesProps) =>
    <CalendarPreferences settings={preferences.calendar} change={calendar => change({ ...preferences, calendar })} />,
}] as const

export type ExtensionId = typeof extensions[number]['id']
export type ExtensionPreferences = {
  enabled: Partial<Record<ExtensionId, boolean>>
  calendar: CalendarSettings
}
type PreferencesProps = {
  preferences: ExtensionPreferences
  change: (preferences: ExtensionPreferences) => void
}

const storageKey = 'motion-extensions'

export function loadExtensionPreferences(): ExtensionPreferences {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
    return {
      enabled: Object.fromEntries(extensions.map(({ id }) => [id, saved?.enabled?.[id] === true])),
      calendar: readCalendarSettings(saved?.calendar),
    }
  } catch {
    return { enabled: {}, calendar: {} }
  }
}

export function saveExtensionPreferences(preferences: ExtensionPreferences) {
  window.localStorage.setItem(storageKey, JSON.stringify(preferences))
}

export function ExtensionsPanel({ preferences, change, initial, close }: PreferencesProps & {
  initial?: ExtensionId; close: () => void
}) {
  const t = useTranslation()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<ExtensionId>(initial ?? extensions[0].id)
  const filter = query.trim().toLocaleLowerCase()
  const visible = extensions.filter(extension =>
    [extension.name, t(extension.name), t(extension.description)].some(value => value.toLocaleLowerCase().includes(filter)))
  const current = visible.find(extension => extension.id === selected) ?? visible[0]

  return <Modal title={t('扩展')} close={close} wide className="extensions-dialog">
    <div className="extensions-layout">
      <nav className="extensions-list" aria-label={t('内置扩展')}>
        <label className="extensions-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" value={query} onChange={event => setQuery(event.currentTarget.value)}
            aria-label={t('搜索扩展')} placeholder={t('搜索扩展')} />
        </label>
        <h3>{t('内置扩展')}</h3>
        {visible.map(({ id, name, Icon }) => <button key={id} type="button" className="extension-list-item"
          aria-current={current?.id === id ? 'true' : undefined} onClick={() => setSelected(id)}>
          <span className="extension-icon"><Icon size={18} /></span>
          <span><strong>{t(name)}</strong><small>{preferences.enabled[id] ? t('已启用') : t('已停用')}</small></span>
        </button>)}
      </nav>
      {current ? <section key={current.id} className="extension-details" aria-label={t(current.name)}>
        <div className="extension-details-heading">
          <span className="extension-icon"><current.Icon size={25} /></span>
          <div><h3>{t(current.name)}</h3><p>{t(current.description)}</p></div>
          {current.available && <button type="button" className={preferences.enabled[current.id] ? 'soft-button' : 'primary'}
            onClick={() => change({ ...preferences, enabled: { ...preferences.enabled, [current.id]: !preferences.enabled[current.id] } })}>
            {preferences.enabled[current.id] ? t('停用') : t('启用')}
          </button>}
        </div>
        {current.available ? <current.Settings preferences={preferences} change={change} /> : <p>{t('此扩展仅在 macOS 客户端可用。')}</p>}
      </section> : <p className="extensions-empty">{t('没有找到匹配的扩展')}</p>}
    </div>
  </Modal>
}
