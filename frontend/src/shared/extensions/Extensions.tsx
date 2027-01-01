import { useEffect, useState, type ReactNode } from 'react'
import { CalendarDays, ClipboardList, Search } from 'lucide-react'
import { ClipboardManager } from './clipboard/Manager'
import { configureClipboard, type InsertClip } from './clipboard/history'
import { useTranslation } from '../i18n'
import { Modal } from '../ui/primitives'
import { isMacDesktop } from '../../platform/runtime'
import { CalendarPreferences } from './Calendar'
import type { CloudSync } from '../sync/useCloudSync'
import { ExtensionControls } from './sync/ExtensionControls'
import { ExtensionSwitch } from './ExtensionSwitch'
import { invoke } from '@tauri-apps/api/core'
import type { ExtensionId, ExtensionPreferences } from './preferences'
import './extensions.css'

// 面板统一渲染页头和开关，扩展只定义分隔线下方的内容。
const extensions = [{
  id: 'calendar',
  name: '日历',
  description: '在菜单栏显示时间，点击时间打开月历。',
  available: isMacDesktop,
  Icon: CalendarDays,
  configure: (next: ExtensionPreferences) => invoke<void>('save_calendar_settings', {
    settings: { ...next.calendar, enabled: !!next.enabled.calendar },
  }),
  Content: ({ preferences, change, sync }: ContentProps) =>
    <CalendarPreferences sync={sync} enabled={!!preferences.enabled.calendar} settings={preferences.calendar} change={calendar => { void change({ ...preferences, calendar }).catch(() => {}) }} />,
}, {
  id: 'clipboard',
  name: '剪贴板历史',
  description: '在本机保存复制的内容，方便搜索和再次使用。',
  available: isMacDesktop,
  Icon: ClipboardList,
  configure: (next: ExtensionPreferences, previous: ExtensionPreferences) =>
    configureClipboard(next.clipboard, !!next.enabled.clipboard, { persist: true, activating: !previous.enabled.clipboard }),
  Content: ({ preferences, change, insert, sync }: ContentProps) =>
    <ClipboardManager sync={sync} config={preferences.clipboard} enabled={!!preferences.enabled.clipboard} insert={insert}
      save={(clipboard, enabled) => change({ ...preferences, clipboard, enabled: { ...preferences.enabled, clipboard: enabled } })} />,
}] as const

type PreferencesProps = {
  preferences: ExtensionPreferences
  change: (preferences: ExtensionPreferences) => void
}
type ContentProps = { sync?: ReactNode; preferences: ExtensionPreferences; change: (value: ExtensionPreferences) => Promise<void>; insert?: InsertClip }

export function ExtensionsPanel({ cloud, openSync, preferences, change, initial, close, insert }: PreferencesProps & {
  cloud?: CloudSync; openSync?: () => void
  initial?: ExtensionId; close: () => void; insert?: InsertClip
}) {
  const t = useTranslation()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<ExtensionId>(initial ?? extensions[0].id)
  useEffect(() => { if (initial) { setSelected(initial); setQuery('') } }, [initial])
  const filter = query.trim().toLocaleLowerCase()
  const visible = extensions.filter(extension =>
    [extension.name, t(extension.name), t(extension.description)].some(value => value.toLocaleLowerCase().includes(filter)))
  const current = visible.find(extension => extension.id === selected) ?? visible[0]
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<{ id: ExtensionId; message: string }>()

  async function save(next: ExtensionPreferences) {
    setFailure(undefined)
    if (!current || saving || preferences.errors[current.id]) return
    setSaving(true)
    try {
      const fallback = await current.configure(next, preferences)
      if (fallback) setFailure({ id: current.id, message: t('剪贴板历史已启用。⇧⌘V 不可用，请在设置中选择其他快捷键。') })
      change(fallback ? { ...next, clipboard: fallback } : next)
    } catch (error) {
      setFailure({ id: current.id, message: error === 'shortcut' ? t('快捷键不可用，请换一个组合') : t('无法保存，请重试') })
      throw error
    } finally { setSaving(false) }
  }

  function toggle(enabled: boolean) {
    if (!current) return
    void save({ ...preferences, enabled: { ...preferences.enabled, [current.id]: enabled } }).catch(() => {})
  }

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
        <header className="extension-details-heading">
          <span className="extension-icon"><current.Icon size={26} aria-hidden="true" /></span>
          <div><h3>{t(current.name)}</h3><p>{t(current.description)}</p></div>
          {current.available && <ExtensionSwitch name={t(current.name)} enabled={!!preferences.enabled[current.id]} disabled={saving || !!preferences.errors[current.id]} change={toggle} />}
        </header>
        {failure?.id === current.id && <p role="alert">{failure.message}</p>}
        <div className="extension-content" inert={saving}>
          {preferences.errors[current.id] ? <p role="alert">{t(preferences.errors[current.id]!)}</p>
            : current.available ? <current.Content preferences={preferences} change={save} insert={insert}
              sync={cloud && <ExtensionControls cloud={cloud} plugin={current.id} open={openSync} details />} />
            : <p className="extensions-empty">{t('此扩展仅在 macOS 客户端可用。')}</p>}
        </div>
      </section> : <p className="extensions-empty">{t('没有找到匹配的扩展')}</p>}
    </div>
  </Modal>
}
