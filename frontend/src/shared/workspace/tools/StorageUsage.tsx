import { useEffect, useRef, useState, type ReactNode } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { RefreshCw } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { SettingRow } from '../../ui/SettingRow'
import { clearHolidayMemory } from '../../extensions/holiday-schedules'
import './storage-usage.css'

type Usage = {
  documents: number; assets: number; clipboard: number; extensions: number; cache: number
  extensionDirectory: string | null
}

function size(bytes: number) {
  const index = Math.min(4, Math.floor(Math.log2(Math.max(1, bytes)) / 10))
  return Number((bytes / 1024 ** index).toFixed(index ? 1 : 0)) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][index]
}

type Action = { kind: 'clear' } | { kind: 'move'; directory: string }

export function StorageUsage({ blocked, busy, children }: {
  blocked: boolean; busy: (value: boolean) => void; children?: ReactNode
}) {
  const t = useTranslation()
  const [usage, update] = useState<Usage>()
  const [loading, setLoading] = useState(true)
  const [pending, confirm] = useState<Action>()
  const [feedback, report] = useState<{ text: string; error?: boolean }>()
  const [revision, refresh] = useState(0)
  const confirmation = useRef<HTMLDivElement>(null)
  const reload = () => refresh(n => n + 1)
  useEffect(() => {
    if (pending) confirmation.current?.scrollIntoView({ block: 'nearest' })
  }, [pending])
  useEffect(() => {
    let active = true
    setLoading(true)
    invoke<Usage>('storage_usage').then(value => {
      if (active) update(value)
    }).catch(reason => {
      if (!active) return
      update(undefined)
      report({ text: reason === '扩展数据目录不可用，请检查磁盘和目录权限' ? reason : '无法统计存储空间，请检查目录权限', error: true })
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [revision])

  async function choose() {
    report(undefined)
    busy(true)
    try {
      const directory = await open({ title: t('选择扩展数据的上级文件夹'), directory: true, multiple: false })
      if (typeof directory !== 'string') return
      if (directory === usage?.extensionDirectory || directory + '/extensions' === usage?.extensionDirectory) return
      confirm({ kind: 'move', directory })
    } catch { report({ text: '无法打开目录选择器', error: true }) }
    finally { busy(false) }
  }

  async function apply(action: Action) {
    busy(true)
    confirm(undefined)
    report(undefined)
    try {
      if (action.kind === 'move') {
        await invoke('change_extension_directory', { directory: action.directory })
        report({ text: t('目录已更新，原目录保留副本') })
      } else {
        const bytes = await invoke<number>('clear_storage_cache')
        clearHolidayMemory()
        report({ text: t('已清理 {0}', size(bytes)) })
      }
    } catch (error) {
      report({ text: typeof error === 'string' ? error : '操作失败，请重试', error: true })
    } finally {
      reload()
      busy(false)
    }
  }

  const items = usage ? [
    { key: 'documents', name: t('文稿'), bytes: usage.documents },
    { key: 'assets', name: t('图片及附件'), bytes: usage.assets },
    ...(usage.extensionDirectory ? [
      { key: 'clipboard', name: t('剪贴板历史'), bytes: usage.clipboard },
      { key: 'extensions', name: t('其他扩展'), bytes: usage.extensions },
    ] : []),
    { key: 'cache', name: t('缓存'), bytes: usage.cache },
  ] : []
  const total = items.reduce((sum, item) => sum + item.bytes, 0)
  const locked = blocked || loading || !!pending
  return <section className="storage-usage" aria-label={t('存储空间')}>
    <header>
      <h3>{t('存储空间')}</h3>
      <span>{usage ? size(total) : loading ? t('计算中…') : '—'}</span>
      <button type="button" className="icon-button" disabled={locked} title={t('刷新存储统计')} aria-label={t('刷新存储统计')}
        onClick={() => { report(undefined); reload() }}><RefreshCw size={13} /></button>
    </header>
    {usage && <>
      <div className="storage-bar" aria-hidden="true">{items.map(item => item.bytes > 0 &&
        <i key={item.key} data-category={item.key} style={{ flexGrow: item.bytes }} />)}</div>
      <ul>{items.map(item => <li key={item.key}><i data-category={item.key} />{item.name} <span>{size(item.bytes)}</span></li>)}</ul>
    </>}
    {children}
    {usage && <>
      {usage.extensionDirectory && <SettingRow label={t('扩展数据目录')} hint={t('将复制扩展设置和剪贴板历史，保留原副本。请避开云盘目录。')} description={
        <span className="settings-value" title={usage.extensionDirectory} dir="auto">{usage.extensionDirectory}</span>
      }>
        <button type="button" className="soft-button" disabled={locked} onClick={choose}>{t('更改目录')}</button>
      </SettingRow>}
      {pending?.kind !== 'move' && <SettingRow label={t('可清理缓存')} hint={usage.extensionDirectory
        ? t('只清理应用缓存和节假日缓存，保留文稿、附件及剪贴板历史。')
        : t('只清理应用缓存，保留文稿和附件。')}>
        <button type="button" className="soft-button" disabled={locked || !usage.cache}
          onClick={() => { report(undefined); confirm({ kind: 'clear' }) }}>{t('清理缓存')}</button>
      </SettingRow>}
      {pending && <div className="storage-confirm" ref={confirmation}>
        <div>{pending.kind === 'clear' ? t('确认清理约 {0} 缓存？', size(usage.cache)) : <>
          <strong dir="auto">{pending.directory.replace(/\/$/, '')}/extensions</strong>
          {t('将复制扩展设置和剪贴板历史，保留原副本。请避开云盘目录。')}
        </>}</div>
        <div><button type="button" className="soft-button" disabled={blocked} onClick={() => confirm(undefined)}>{t('取消')}</button>
          <button type="button" className="soft-button" disabled={blocked} onClick={() => apply(pending)}>
            {pending.kind === 'clear' ? t('确认清理') : t('复制并切换')}</button></div>
      </div>}
    </>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'} className={'settings-feedback' + (feedback.error ? ' form-error' : '')}>{t(feedback.text)}</p>}
  </section>
}
