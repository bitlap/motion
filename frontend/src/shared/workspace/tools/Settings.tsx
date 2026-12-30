import { WebAccess } from '../../../platform/desktop/WebAccess'
import { supportsWebHost } from '../../../platform/desktop/webHost'
import { hosted, signOut } from '../../../platform/web/client'
import { isAndroid, isMacAppStore, supportsUpdater } from '../../../platform/runtime'
import { HelpGuide } from '../../ui/HelpGuide'
import { AppInformation } from '../../ui/AppInformation'
import { languages, setLocale, useLanguagePreference, useTranslation, type LanguagePreference } from '../../i18n'
import { useRef, useState } from 'react'
import { ChevronDown, Cloud, Settings2, Info, CircleHelp } from 'lucide-react'
import { CloudSyncSettings } from '../../sync/CloudSyncPanels'
import type { CloudSync } from '../../sync/useCloudSync'
import type { Preferences, Theme } from '../../ui/preferences'
import { chooseDataDirectory, isNative, isMobile, type NativeStorageSettings } from '../../data/storage'
import { Modal } from '../../ui/primitives'
import { StorageUsage } from './StorageUsage'
import { SettingRow } from '../../ui/SettingRow'

const themes = [
  { id: 'system', label: '跟随系统' }, { id: 'light', label: '浅色' }, { id: 'dark', label: '深色' },
] as const

export type SettingsSection = 'general' | 'sync' | 'help' | 'about'

export function SettingsPanel({ manageSync, showBackups, section, select, display, changeDisplay, close, cloud, storage, moveStorage, checkForUpdates, showArchive }: {
  manageSync?:()=>void
  showBackups?: () => void
  section: SettingsSection; select: (section: SettingsSection) => void
  display: Preferences; changeDisplay: (value: Preferences) => Promise<void>; close: () => void
  cloud: CloudSync
  storage?: NativeStorageSettings; moveStorage: (directory: string) => Promise<void>
  checkForUpdates: () => void; showArchive: () => void
}) {
  const t = useTranslation()
  const language = useLanguagePreference()
  const selectedItem = useRef<HTMLButtonElement>(null)
  const title = section === 'general' ? t('通用') : section === 'sync' ? t('云同步') : section === 'help' ? t('使用帮助') : t('关于 Motion')
  const [moving, setMoving] = useState(false)
  const [managing, setManaging] = useState(false)
  const blocked = moving || managing || cloud.changingTarget
  const [savingTheme, setSavingTheme] = useState(false)
  const [storageError, setStorageError] = useState('')
  const [languageError, setLanguageError] = useState(false)

  async function chooseDirectory(current: string) {
    setMoving(true)
    setStorageError('')
    try {
      const directory = await chooseDataDirectory(current)
      if (typeof directory === 'string') await moveStorage(directory)
    } catch (failure) {
      setStorageError(typeof failure === 'string' ? failure : failure instanceof Error ? failure.message : t('无法更改数据目录'))
    } finally { setMoving(false) }
  }

  return <Modal presentation="sheet" fitContent title={t('设置')} dismissDisabled={blocked} close={close} initialFocus={selectedItem} className="settings-dialog">
    <nav className="settings-nav" data-sections="4" aria-label={t('设置导航')} onKeyDown={event => {
      if (blocked || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
      const index = buttons.findIndex(button => button === event.target)
      if (index < 0) return
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : (index + (event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length
      event.preventDefault()
      buttons[next]?.focus()
    }}>
      <button type="button" className="settings-nav-parent" aria-current={section === 'general' ? 'page' : undefined}
        aria-controls="settings-page" ref={section === 'general' ? selectedItem : undefined}
        disabled={blocked} onClick={() => select('general')}>
        <Settings2 size={16} aria-hidden="true" /><span>{t('通用')}</span>
      </button>
      {isNative && <button type="button" className="settings-nav-parent" aria-current={section === 'sync' ? 'page' : undefined}
        aria-controls="settings-page" ref={section === 'sync' ? selectedItem : undefined}
        disabled={blocked} onClick={() => select('sync')}>
        <Cloud size={16} aria-hidden="true" /><span>{t('云同步')}</span>
      </button>}
      <button type="button" className="settings-nav-parent" aria-current={section === 'help' ? 'page' : undefined}
        aria-controls="settings-page" ref={section === 'help' ? selectedItem : undefined}
        disabled={blocked} onClick={() => select('help')}>
        <CircleHelp size={16} aria-hidden="true" /><span>{t('帮助')}</span>
      </button>
      <button type="button" className="settings-nav-parent" aria-current={section === 'about' ? 'page' : undefined}
        aria-controls="settings-page" ref={section === 'about' ? selectedItem : undefined}
        disabled={blocked} onClick={() => select('about')}>
        <Info size={16} aria-hidden="true" /><span>{t('关于 Motion')}</span>
      </button>
    </nav>
    <section className="settings-content" id="settings-page" key={section} aria-labelledby="settings-page-title">
      <h2 className="settings-panel-title" id="settings-page-title">{title}</h2>
      {section === 'general' ? <>
        <SettingRow label={t('使用帮助')} description={t('可离线阅读使用、同步删除和备份说明。')}>
          <button type="button" className="soft-button" disabled={blocked} onClick={() => select('help')}>{t('打开使用指南')}</button>
        </SettingRow>
        <SettingRow label={t('主题')} htmlFor="settings-theme">
          <div className="settings-select">
            <select id="settings-theme" value={display.theme} disabled={savingTheme || blocked}
              onChange={async event => {
                const theme = event.currentTarget.value as Theme
                setSavingTheme(true)
                try { await changeDisplay({ ...display, theme }) }
                finally { setSavingTheme(false) }
              }}>
              {themes.map(({ id, label }) => <option key={id} value={id}>{t(label)}</option>)}
            </select>
            <ChevronDown size={13} aria-hidden="true" />
          </div>
        </SettingRow>
        <SettingRow label={t('语言')} htmlFor="settings-language">
          <div className="settings-select">
            <select id="settings-language" value={language} onChange={event => {
              setLanguageError(false)
              try { setLocale(event.currentTarget.value as LanguagePreference) }
              catch { setLanguageError(true) }
            }}>
              <option value="system">{t('跟随系统')}</option>
              {Object.entries(languages).map(([id, label]) => <option key={id} value={id} lang={id}>{label}</option>)}
            </select>
            <ChevronDown size={13} aria-hidden="true" />
          </div>
        </SettingRow>
        {supportsWebHost && <WebAccess />}
        {hosted && <SettingRow label={t('Web 访问')} description={location.host}>
          <button className="soft-button" onClick={signOut}>{t('断开连接')}</button>
        </SettingRow>}
        {languageError && <p className="settings-feedback form-error" role="alert">{t('无法保存语言设置')}</p>}
        {isMobile && <>
          <SettingRow label={t('应用数据')} description={t('资料保存在应用沙盒中，可通过备份导出和迁移。')}>
            <button type="button" className="soft-button" onClick={showArchive}>{t('导入与导出')}</button>
          </SettingRow>
          <SettingRow label={t('软件更新')} description={isAndroid
            ? t('从 GitHub Release 下载新版 APK 覆盖安装。更新前请备份资料。')
            : t('通过 TestFlight 或 App Store 获取应用更新。')}>{null}</SettingRow>
        </>}
        {storage && !isMobile && <>
          <SettingRow label={t('数据目录')} description={<span className="settings-value" title={storage.dataDirectory} dir="auto">
            {storage.dataDirectory}
          </span>}>
            <button type="button" className="soft-button" title={t('将资料复制到新目录，原目录保留副本')}
              disabled={blocked} onClick={() => void chooseDirectory(storage.dataDirectory)}>
              {moving ? t('正在处理…') : t('更改目录')}
            </button>
          </SettingRow>
          <p className="settings-feedback">{t('默认资料库保存在应用数据目录；选择云盘目录会叠加系统同步。')}</p>
          {moving && <p className="settings-feedback" role="status">{t('将资料复制到新目录，原目录保留副本。')}</p>}
          {storageError && <p className="settings-feedback form-error" role="alert">{t(storageError)}</p>}
        </>}
        {storage && <StorageUsage key={storage.dataDirectory} blocked={blocked} busy={setManaging} />}
        {showBackups && <SettingRow label={t('本地备份')} description={t('定时备份、校验与恢复')}>
          <button className="soft-button" disabled={blocked} onClick={showBackups}>{t('管理备份')}</button></SettingRow>}
        {managing && <p role="status" className="settings-feedback">{t('正在处理…')}</p>}
        {isMacAppStore && <SettingRow label={t('软件更新')} description={t('通过 TestFlight 或 App Store 获取应用更新。')}>{null}</SettingRow>}
        {supportsUpdater && <SettingRow label={t('软件更新')}>
          <button type="button" className="soft-button" disabled={blocked} onClick={checkForUpdates}>{t('检查更新…')}</button>
        </SettingRow>}
      </> : section === 'sync' ? <CloudSyncSettings cloud={cloud} manage={manageSync} /> : section === 'help' ? <HelpGuide /> : <AppInformation />}
    </section>
  </Modal>
}
