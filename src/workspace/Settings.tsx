import { useRef, useState } from 'react'
import { ChevronDown, Layers, Settings2 } from 'lucide-react'
import { CloudSyncSettings } from '../sync/CosPanels'
import type { CloudSync } from '../sync/useCloudSync'
import type { ProjectSpace } from '../data/model'
import type { Preferences, Theme } from '../ui/preferences'
import { SpaceIcon } from './ProjectSpaces'
import { chooseDataDirectory, isDesktop, type DesktopStorageSettings } from '../data/storage'
import { Modal } from '../ui/primitives'
import { SettingRow } from '../ui/SettingRow'

const themes = [
  { id: 'system', label: '跟随系统' }, { id: 'light', label: '浅色' }, { id: 'dark', label: '深色' },
] as const

const sections = [
  { id: 'global', label: '全局', Icon: Settings2 },
  { id: 'space', label: '项目空间', Icon: Layers },
] as const
export type SettingsSection = typeof sections[number]['id']

export function SettingsPanel({ section, select, space, display, changeDisplay, close, createSpace, changeIcon, importArchive, exportArchive, exporting, cloud, configureCos, storage, moveStorage }: {
  section: SettingsSection; select: (section: SettingsSection) => void
  space: ProjectSpace; display: Preferences; changeDisplay: (value: Preferences) => Promise<void>
  close: () => void; createSpace: () => void; changeIcon: () => void
  importArchive: () => void; exportArchive: () => void; exporting: boolean
  cloud: CloudSync; configureCos: () => void
  storage?: DesktopStorageSettings; moveStorage: (directory: string) => Promise<void>
}) {
  const selectedTab = useRef<HTMLButtonElement>(null)
  const [moving, setMoving] = useState(false)
  const [savingTheme, setSavingTheme] = useState(false)
  const [storageError, setStorageError] = useState('')

  async function chooseDirectory(current: string) {
    setMoving(true)
    setStorageError('')
    try {
      const directory = await chooseDataDirectory(current)
      if (typeof directory === 'string') await moveStorage(directory)
    } catch (failure) {
      setStorageError(typeof failure === 'string' ? failure : failure instanceof Error ? failure.message : '无法更改数据目录')
    } finally { setMoving(false) }
  }

  return <Modal title="设置" close={() => { if (!moving) close() }} initialFocus={selectedTab} className="settings-dialog">
    <div className="settings-nav" role="tablist" aria-label="设置分类" aria-orientation="vertical" onKeyDown={event => {
      const { key } = event
      if (moving || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return
      const next = key === 'Home' ? 'global' : key === 'End' ? 'space' : section === 'global' ? 'space' : 'global'
      event.preventDefault()
      event.currentTarget.querySelector<HTMLButtonElement>(`#settings-tab-${next}`)?.focus()
      select(next)
    }}>
      {sections.map(({ id, label, Icon }) => <button type="button" role="tab" key={id} id={`settings-tab-${id}`}
        aria-controls={`settings-panel-${id}`} aria-selected={section === id} tabIndex={section === id ? 0 : -1} disabled={moving}
        ref={section === id ? selectedTab : undefined} onClick={event => {
          event.currentTarget.focus()
          select(id)
        }}><Icon size={15} aria-hidden="true" />{label}</button>)}
    </div>
    <div className="settings-content" role="tabpanel" id="settings-panel-global" aria-labelledby="settings-tab-global" hidden={section !== 'global'}>
      <h2 className="settings-panel-title">全局</h2>
      <section className="settings-section">
        <h3>外观</h3>
        <SettingRow label="主题" htmlFor="settings-theme">
          <div className="settings-select">
            <select id="settings-theme" value={display.theme} disabled={savingTheme || moving}
              onChange={async event => {
                const theme = event.currentTarget.value as Theme
                setSavingTheme(true)
                try { await changeDisplay({ ...display, theme }) }
                finally { setSavingTheme(false) }
              }}>
              {themes.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
            <ChevronDown size={13} aria-hidden="true" />
          </div>
        </SettingRow>
      </section>
      {storage && <section className="settings-section">
        <h3>存储</h3>
        <SettingRow label="数据目录" description={<span className="settings-value" title={storage.dataDirectory} dir="auto">
          {storage.dataDirectory}
        </span>}>
          <button type="button" className="soft-button" title="将资料复制到新目录，原目录保留副本"
            disabled={moving} onClick={() => void chooseDirectory(storage.dataDirectory)}>
            {moving ? '正在处理…' : '更改目录'}
          </button>
        </SettingRow>
        {moving && <p className="settings-feedback" role="status">将资料复制到新目录，原目录保留副本。</p>}
        {storageError && <p className="settings-feedback form-error" role="alert">{storageError}</p>}
      </section>}
      {isDesktop && <CloudSyncSettings cloud={cloud} configure={configureCos} disabled={moving} />}
    </div>
    <div className="settings-content" role="tabpanel" id="settings-panel-space" aria-labelledby="settings-tab-space" hidden={section !== 'space'}>
      <h2 className="settings-panel-title">项目空间</h2>
      <section className="settings-section">
        <h3>常规</h3>
        <SettingRow label="当前空间" description={<span className="settings-space">
          <SpaceIcon space={space} /><span className="settings-value" title={space.name}>{space.name}</span>
        </span>}>
          <button type="button" className="soft-button" onClick={changeIcon}>更改图标</button>
        </SettingRow>
        <SettingRow label="新建项目空间">
          <button type="button" className="soft-button" onClick={createSpace}>新建</button>
        </SettingRow>
      </section>
      <section className="settings-section">
        <h3>导入与备份</h3>
        <SettingRow label="导入资料" description="Notion 导出包或 Motion 备份">
          <button type="button" className="soft-button" onClick={importArchive}>导入</button>
        </SettingRow>
        <SettingRow label="导出备份" description="将当前空间和附件打包为 ZIP">
          <button type="button" className="soft-button" onClick={exportArchive} disabled={exporting}>
            {exporting ? '正在导出…' : '导出'}
          </button>
        </SettingRow>
      </section>
    </div>
  </Modal>
}
