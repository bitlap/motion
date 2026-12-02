import { useRef } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, Layers, Monitor, Moon, Plus, Settings2, Sun } from 'lucide-react'
import { CloudSyncSettings } from '../sync/CosPanels'
import type { CloudSync } from '../sync/useCloudSync'
import type { ProjectSpace } from '../data/model'
import type { Preferences, Theme } from '../ui/preferences'
import { SpaceIcon } from './ProjectSpaces'
import { isDesktop } from '../data/storage'
import { Modal } from '../ui/primitives'

const themes = [
  { id: 'system', label: '跟随系统', Icon: Monitor }, { id: 'light', label: '浅色', Icon: Sun }, { id: 'dark', label: '深色', Icon: Moon },
] satisfies { id: Theme; label: string; Icon: typeof Sun }[]

const sections = [
  { id: 'global', label: '全局', Icon: Settings2 },
  { id: 'space', label: '项目空间', Icon: Layers },
] as const
export type SettingsSection = typeof sections[number]['id']

export function SettingsPanel({ section, select, space, display, changeDisplay, close, createSpace, changeIcon, importArchive, exportArchive, exporting, cloud, configureCos }: {
  section: SettingsSection; select: (section: SettingsSection) => void
  space: ProjectSpace; display: Preferences; changeDisplay: (value: Preferences) => void
  close: () => void; createSpace: () => void; changeIcon: () => void
  importArchive: () => void; exportArchive: () => void; exporting: boolean
  cloud: CloudSync; configureCos: () => void
}) {
  const selectedTab = useRef<HTMLButtonElement>(null)

  return <Modal title="设置" close={close} initialFocus={selectedTab} className="settings-dialog">
    <div className="settings-nav" role="tablist" aria-label="设置分类" aria-orientation="vertical" onKeyDown={event => {
      const { key } = event
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return
      const next = key === 'Home' ? 'global' : key === 'End' ? 'space' : section === 'global' ? 'space' : 'global'
      event.preventDefault()
      event.currentTarget.querySelector<HTMLButtonElement>(`#settings-tab-${next}`)?.focus()
      select(next)
    }}>
      {sections.map(({ id, label, Icon }) => <button type="button" role="tab" key={id} id={`settings-tab-${id}`}
        aria-controls={`settings-panel-${id}`} aria-selected={section === id} tabIndex={section === id ? 0 : -1}
        ref={section === id ? selectedTab : undefined} onClick={event => {
          event.currentTarget.focus()
          select(id)
        }}><Icon size={15} aria-hidden="true" />{label}</button>)}
    </div>
    <div className="settings-content" role="tabpanel" id="settings-panel-global" aria-labelledby="settings-tab-global" hidden={section !== 'global'}>
      <section className="settings-section">
        <h3>显示</h3>
        <div className="theme-options" role="group" aria-label="应用主题">
          {themes.map(({ id, label, Icon }) => <button type="button" key={id} aria-pressed={display.theme === id}
            onClick={() => changeDisplay({ ...display, theme: id })}><Icon size={16} aria-hidden="true" />{label}</button>)}
        </div>
      </section>
      {isDesktop && <CloudSyncSettings cloud={cloud} configure={configureCos} />}
    </div>
    <div className="settings-content" role="tabpanel" id="settings-panel-space" aria-labelledby="settings-tab-space" hidden={section !== 'space'}>
      <section className="settings-section">
        <h3>当前空间</h3>
        <div className="settings-row">
          <SpaceIcon space={space} /><strong title={space.name}>{space.name}</strong>
          <button type="button" className="soft-button" onClick={changeIcon}>更改空间图标</button>
        </div>
        <button type="button" className="settings-command" onClick={createSpace}><Plus size={16} />新建项目空间</button>
      </section>
      <section className="settings-section">
        <h3>导入与备份</h3>
        <p>{isDesktop ? '当前空间的资料保存在本机。' : '当前空间的资料保存在此浏览器。'}</p>
        <div className="settings-actions">
          <button type="button" className="soft-button" onClick={importArchive}><ArrowUpFromLine size={16} />导入资料</button>
          <button type="button" className="soft-button" onClick={exportArchive} disabled={exporting}>
            <ArrowDownToLine size={16} />{exporting ? '正在导出…' : '导出当前空间'}
          </button>
        </div>
      </section>
    </div>
  </Modal>
}
