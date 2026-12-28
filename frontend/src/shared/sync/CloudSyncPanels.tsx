import { useTranslation, getLocale } from '../i18n'
import { useEffect, useState } from 'react'
import { Modal } from '../ui/primitives'
import { ChevronDown, CircleCheck, Cloud, CloudAlert, Eye, EyeOff, RefreshCw } from 'lucide-react'
import {
  checkStorageAccess, supportsICloud, providerLabel, revealStorageSecrets, storageError,
  type StorageConfig, type StorageProfile, type StorageProvider,
} from './objectStorage'
import { ExtensionControls } from '../extensions/sync/ExtensionControls'
import { SettingRow } from '../ui/SettingRow'
import type { CloudSync } from './useCloudSync'

export function CloudSyncStatus({ cloud, open }: { cloud: CloudSync; open: () => void }) {
  const t = useTranslation()
  const status = cloud.busy ? { state: 'busy', label: cloud.transfer
    ? t('同步中') + ' ' + cloud.transfer.completed + '/' + cloud.transfer.total : t('同步中'), Icon: RefreshCw }
    : cloud.paused ? { state:'idle',label:t('已暂停'),Icon:Cloud }
    : !cloud.config ? { state: 'setup', label: t('配置云同步'), Icon: Cloud }
    : cloud.error || cloud.extensions?.failed || cloud.result?.errors.length ? { state: 'error', label: t('同步失败'), Icon: CloudAlert }
    : cloud.result?.conflicts.length ? { state: 'error', label: t('同步冲突'), Icon: CloudAlert }
    : cloud.extensions?.locked ? { state: 'idle', label: t('待解锁'), Icon: Cloud }
    : cloud.pending ? { state: 'idle', label: t('待同步'), Icon: Cloud }
    : { state: 'success', label: t(cloud.config?.provider === 'icloud' ? '已写入 iCloud' : '已同步'), Icon: CircleCheck }
  // 只使用成功完成同步时记录的时间；失败或待同步时保留上次成功时间。
  const syncedAt = cloud.config && cloud.lastSync ? new Date(cloud.lastSync) : undefined
  const now = new Date()
  const recentTime = syncedAt && [syncedAt.toLocaleTimeString(getLocale(), { timeStyle: 'short' }),
    syncedAt.toDateString() !== now.toDateString() && syncedAt.toLocaleDateString(getLocale(), {
      month: 'numeric', day: 'numeric', ...(syncedAt.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
    }),
  ].filter(Boolean).join(' · ')
  const lastSync = syncedAt && t('上次同步 {0}', syncedAt.toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'medium' }))
  const description = [status.label, lastSync].filter(Boolean).join(' · ')
  const title = [description, cloud.transfer?.name, syncedAt && cloud.config?.provider === 'icloud' && t('已写入 iCloud 云盘，系统将在后台上传')].filter(Boolean).join('\n')

  return <button type="button" className="cloud-sync-status" data-state={status.state} title={title}
    aria-label={cloud.config ? t('{0}，打开同步管理', description) : status.label} onClick={open}>
    <status.Icon size={16} aria-hidden="true" /><span className="cloud-sync-copy"><span>{status.label}</span>
      {syncedAt && recentTime && <time dateTime={syncedAt.toISOString()} title={lastSync}>{t('最近同步 {0}', recentTime)}</time>}
    </span>
  </button>
}

function initialProfile(provider: StorageProvider, config: StorageConfig | null): StorageProfile {
  return {
    provider, bucket: '', region: provider === 's3' ? 'us-east-1' : '', prefix: 'motion',
    endpoint: '', pathStyle: provider === 's3', ...config,
    secretId: '', secretKey: '', token: '',
  }
}

function StorageSettingsForm({ provider, cloud, pending, setPending }: {
  provider: StorageProvider; cloud: CloudSync; pending: boolean; setPending: (value: boolean) => void
}) {
  const t = useTranslation()
  const config = cloud.connections[provider]
  const [draft, setDraft] = useState<StorageProfile>()
  const profile = draft ?? initialProfile(provider, config)
  const [showSecrets, setShowSecrets] = useState(false)
  const [revealed, setRevealed] = useState<Pick<StorageProfile, 'secretId' | 'secretKey'>>()
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>()
  const disabled = pending || cloud.busy
  const isS3 = provider === 's3'
  const canReuse = !!config && (!isS3 || (
    profile.endpoint.trim().replace(/\/+$/, '') === config.endpoint && profile.pathStyle === config.pathStyle
    && (profile.pathStyle || profile.bucket.trim() === config.bucket)
  ))
  const hasCredentialInput = !!(profile.secretId || profile.secretKey || profile.token)
  const stored = canReuse && !hasCredentialInput
  const masked = stored ? '••••••••••••' : undefined
  const eyeLabel = showSecrets ? t('隐藏密钥') : t('显示密钥')

  function field<K extends Exclude<keyof StorageProfile, 'provider'>>(key: K, value: StorageProfile[K]) {
    setDraft({ ...profile, [key]: value })
    if (key === 'endpoint' || key === 'pathStyle' || (isS3 && !profile.pathStyle && key === 'bucket')) {
      setRevealed(undefined)
      setShowSecrets(false)
    }
    setFeedback(undefined)
  }

  async function run(action: () => Promise<void>) {
    setPending(true)
    setFeedback(undefined)
    try { await action() }
    catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) setFeedback({ text: storageError(error, t('云存储操作失败，请重试')), error: true }) }
    finally { setPending(false) }
  }

  function toggleSecrets() {
    if (showSecrets) {
      setRevealed(undefined)
      setShowSecrets(false)
    } else if (stored && config) {
      void run(async () => {
        setRevealed(await revealStorageSecrets(config))
        setShowSecrets(true)
      })
    } else {
      setShowSecrets(true)
    }
  }

  function resetDraft(message: string) {
    setDraft(undefined)
    setRevealed(undefined)
    setShowSecrets(false)
    setFeedback({ text: message })
  }

  return <form className="form-stack storage-config-form" autoComplete="off" onSubmit={event => {
    event.preventDefault()
    if (!disabled) void run(async () => {
      await cloud.save(profile)
      resetDraft(t('同步配置已保存。'))
    })
  }}>
    {isS3 && <SettingRow label="Endpoint" htmlFor="sync-endpoint" description={/^http:\/\//i.test(profile.endpoint.trim()) ? t('HTTP 连接未加密') : undefined}>
      <input id="sync-endpoint" type="url" required disabled={disabled} spellCheck={false} value={profile.endpoint}
        placeholder="https://s3.us-east-1.amazonaws.com" onChange={event => field('endpoint', event.target.value)} />
    </SettingRow>}
    <SettingRow label={t('存储桶')} htmlFor="sync-bucket">
      <input id="sync-bucket" required disabled={disabled} spellCheck={false} value={profile.bucket}
        placeholder={isS3 ? 'my-bucket' : 'my-bucket-1250000000'} onChange={event => field('bucket', event.target.value)} />
    </SettingRow>
    <SettingRow label={t('地域')} htmlFor="sync-region">
      <input id="sync-region" required disabled={disabled} spellCheck={false} value={profile.region}
        placeholder={isS3 ? 'us-east-1' : 'ap-guangzhou'} onChange={event => field('region', event.target.value)} />
    </SettingRow>
    <SettingRow label={t('目录前缀')} htmlFor="sync-prefix">
      <input id="sync-prefix" disabled={disabled} spellCheck={false} value={profile.prefix} placeholder="motion"
        onChange={event => field('prefix', event.target.value)} />
    </SettingRow>
    {isS3 && <SettingRow label={t('寻址方式')} htmlFor="sync-addressing">
      <select id="sync-addressing" disabled={disabled} value={profile.pathStyle ? 'path' : 'host'}
        onChange={event => field('pathStyle', event.target.value === 'path')}>
        <option value="path">{t('路径式（Path-style）')}</option>
        <option value="host">{t('虚拟主机式（Virtual-hosted）')}</option>
      </select>
    </SettingRow>}
    <SettingRow label={isS3 ? 'Access Key ID' : 'SecretId'} htmlFor="sync-secret-id">
      <input id="sync-secret-id" required={!stored} disabled={disabled} autoComplete="off" spellCheck={false}
        placeholder={masked} value={revealed?.secretId ?? profile.secretId} readOnly={!!revealed}
        onChange={event => field('secretId', event.target.value)} />
    </SettingRow>
    <SettingRow label={isS3 ? 'Secret Access Key' : 'SecretKey'} htmlFor="sync-secret-key">
      <div className="storage-secret-input">
        <input id="sync-secret-key" required={!stored} disabled={disabled} type={showSecrets ? 'text' : 'password'}
          autoComplete="new-password" spellCheck={false} placeholder={masked}
          value={revealed?.secretKey ?? profile.secretKey} readOnly={!!revealed}
          onChange={event => field('secretKey', event.target.value)} />
        <button type="button" className="icon-button" title={eyeLabel} aria-label={eyeLabel}
          aria-controls="sync-secret-key" disabled={disabled} onClick={toggleSecrets}>
          {showSecrets ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
        </button>
      </div>
    </SettingRow>
    <SettingRow label={t('临时令牌（可选）')} htmlFor="sync-token">
      <input id="sync-token" type="password" disabled={disabled} autoComplete="new-password" value={profile.token}
        onChange={event => field('token', event.target.value)} />
    </SettingRow>
    <p className="storage-feedback">{t('保存后使用所选服务。访问密钥仅在本次运行期间有效。')}</p>
    {feedback ? <p className={feedback.error ? 'form-error' : 'storage-feedback'} role={feedback.error ? 'alert' : 'status'}>{t(feedback.text)}</p>
      : cloud.configError && <p className="form-error" role="alert">{t(cloud.configError)}</p>}
    <div className="modal-actions storage-config-actions">
      {config && <button type="button" className="soft-button" disabled={disabled}
        onClick={() => void run(async () => {
          await cloud.disconnect(provider)
          resetDraft(t('已断开连接。'))
        })}>{t('断开配置')}</button>}
      <button type="button" className="soft-button" disabled={disabled} onClick={event => {
        if (!event.currentTarget.form?.reportValidity()) return
        void run(async () => { await checkStorageAccess(profile); setFeedback({ text: t('可以读取同步目录。') }) })
      }}>{t('测试连接')}</button>
      <button type="submit" className="primary" disabled={disabled}>{t('保存并使用')}</button>
    </div>
  </form>
}

function ICloudSettings({ cloud, pending, setPending }: { cloud: CloudSync; pending: boolean; setPending: (value: boolean) => void }) {
  const t = useTranslation()
  const [error, setError] = useState('')
  const status = cloud.connections.icloudStatus
  const active = cloud.connections.active === 'icloud'
  async function run(action: () => Promise<void>) {
    setPending(true); setError('')
    try { await action() }
    catch (failure) { if (!(failure instanceof DOMException && failure.name === 'AbortError')) setError(storageError(failure, '无法连接 iCloud')) }
    finally { setPending(false) }
  }
  return <div className="form-stack storage-config-form">
    <SettingRow label="iCloud" description={<span role="status">{t(status.message)}</span>}>
      <button type="button" className="soft-button" disabled={pending || cloud.busy}
        onClick={() => void run(() => cloud.refreshConnections())}>{t('重新检查')}</button>
    </SettingRow>
    <p className="storage-feedback">{t('使用系统 Apple 账户，无需填写密钥。请开启 iCloud 云盘，并允许 Motion 使用 iCloud。')}</p>
    <p className="storage-feedback">{t('连接后默认自动同步文档、项目空间和附件。本机保留离线副本，iCloud 负责后台上传；其他设备收到文件可能需要一些时间。')}</p>
    <p className="storage-feedback">{t('在登录同一 Apple 账户的 Mac、iPhone 或 iPad 上连接 iCloud，即可同步 Motion 数据。')}</p>
    {error && <p className="form-error" role="alert">{t(error)}</p>}
    {cloud.configError && <p className="form-error" role="alert">{t(cloud.configError)}</p>}
    <div className="modal-actions storage-config-actions">
      {(active || status.selected) && <button type="button" className="soft-button" disabled={pending || cloud.busy}
        onClick={() => void run(() => cloud.disconnect('icloud'))}>{t('断开配置')}</button>}
      {!active && <button type="button" className="primary" disabled={pending || cloud.busy || !status.available}
          onClick={() => void run(async () => {
            const config = cloud.connections.icloud
            if (!config) throw new Error(status.message)
            await cloud.save({ ...config, secretId: '', secretKey: '', token: '' })
          })}>{t('连接 iCloud')}</button>}
    </div>
  </div>
}

export function CloudSyncSettings({ cloud,manage }: { cloud: CloudSync; manage?:()=>void }) {
  const t = useTranslation()
  const [selectedProvider, setSelectedProvider] = useState<StorageProvider>()
  const [pending, setPending] = useState(false)
  useEffect(() => () => cloud.cancelTargetChange(), [cloud.cancelTargetChange])
  const activeProvider = cloud.connections.active
  const provider = selectedProvider ?? activeProvider ?? ((cloud.connections.icloudStatus.selected || cloud.connections.icloudStatus.available) ? 'icloud' : cloud.connections.s3 && !cloud.connections.cos ? 's3' : 'cos')
  const active = activeProvider === provider
  const { conflicts = [], errors = [], uploaded = 0, downloaded = 0 } = cloud.result ?? {}
  const time = cloud.lastSync ? new Date(cloud.lastSync).toLocaleTimeString(getLocale()) : ''
  const latest = activeProvider === 'icloud' ? t('已写入 iCloud 云盘，系统将在后台上传') : uploaded || downloaded ? t('上传 {0} 个版本，更新 {1} 个空间', uploaded, downloaded) : t('已是最新版本')
  let state = time ? `${latest} · ${time}` : latest
  if (cloud.busy) state = t('正在同步…')
  else if (cloud.paused) state=t('同步已暂停')
  else if (conflicts.length) state = t('有同步冲突')
  else if (cloud.error || cloud.extensions?.failed || errors.length) state = t('同步失败')
  else if (cloud.pending) state = time ? t('待同步 · 上次同步 {0}', time) : t('待同步')

  const targetChange = cloud.targetChange
  return <>
    {targetChange && <Modal presentation="sheet" fitContent
      title={t(targetChange.to ? '切换同步源' : '断开同步源')} close={cloud.cancelTargetChange}>{dismiss => <>
      <div className="form-stack">
        <p>{t('当前同步源：{0}', t(providerLabel[targetChange.from.provider]))}
          {targetChange.from.provider !== 'icloud' && <span> · {targetChange.from.bucket} / {targetChange.from.prefix}</span>}</p>
        {targetChange.to && <p>{t('新的同步源：{0}', t(providerLabel[targetChange.to.provider]))}
          {targetChange.to.provider !== 'icloud' && <span> · {targetChange.to.bucket} / {targetChange.to.prefix}</span>}</p>}
        <p>{t('本机副本和原云端资料都会保留，原云端独有的资料不会自动迁移。')}</p>
        {targetChange.unsynced && <p role="status">{t('本机资料可能尚未上传到当前同步源。可取消后先同步，也可确认后使用本机副本继续。')}</p>}
        {targetChange.to && <p>{t('新同步源首次同步时会检查版本；有冲突的空间暂停同步，由你选择是否保留两份并继续。')}</p>}
        <div className="modal-actions">
          <button type="button" className="soft-button" onClick={dismiss}>{t('取消')}</button>
          <button type="button" className="primary" onClick={cloud.confirmTargetChange}>{t(targetChange.to ? '确认切换' : '确认断开')}</button>
        </div>
      </div>
    </>}</Modal>}
    <div className="settings-sync-provider">
      <SettingRow label={t('服务商')} htmlFor="sync-provider" description={
        <span className="sync-provider-status" id="sync-provider-status" role="status">
          <span>{t('当前生效')}</span>{' '}
          <strong>{activeProvider ? t(providerLabel[activeProvider]) : t('未配置')}</strong>
        </span>
      }>
        <div className="settings-select">
          <select id="sync-provider" aria-describedby="sync-provider-status" value={provider} disabled={pending || cloud.busy}
            onChange={event => setSelectedProvider(event.target.value as StorageProvider)}>
            {supportsICloud && <option value="icloud">iCloud</option>}
            <option value="cos">{t(providerLabel.cos)}</option>
            <option value="s3">{t(providerLabel.s3)}</option>
          </select>
          <ChevronDown size={13} aria-hidden="true" />
        </div>
      </SettingRow>
    </div>
    {provider === 'icloud' ? <ICloudSettings cloud={cloud} pending={pending} setPending={setPending} />
      : <StorageSettingsForm key={provider} cloud={cloud} provider={provider} pending={pending} setPending={setPending} />}
    {!activeProvider && manage && <SettingRow label={t('同步管理')}><button className="soft-button" onClick={manage} disabled={pending}>{t('查看详情')}</button></SettingRow>}
    {active && <div className="settings-sync-controls">
      <SettingRow label={t('自动同步')} htmlFor="settings-auto-sync">
        <input id="settings-auto-sync" className="settings-switch" type="checkbox" role="switch" disabled={pending}
          checked={cloud.automatic} onChange={event => cloud.setAutomatic(event.target.checked)} />
      </SettingRow>
      <ExtensionControls cloud={cloud} />
      {manage && <SettingRow label={t('同步管理')}><button className="soft-button" onClick={manage} disabled={pending}>{t('查看详情')}</button></SettingRow>}
      <SettingRow label={t('手动同步')} description={<span role="status">{state}</span>}>
        <button type="button" className="soft-button" disabled={pending || cloud.busy} onClick={() => cloud.paused?cloud.resume():void cloud.run()}>
          <RefreshCw size={15} />{cloud.paused?t('继续同步'):cloud.busy ? t('正在同步…') : t('立即同步')}
        </button>
      </SettingRow>
      {conflicts.length > 0 && <SettingRow label={t('同步冲突')} description={<span role="status">{t('本机与云端都有改动，已暂停同步 {0}。', new Intl.ListFormat(getLocale()).format(conflicts))}<br />{t('在原空间内保留冲突文档的两个版本，不创建新空间。')}</span>}>
        <button type="button" className="primary" disabled={pending || cloud.busy || cloud.paused}
          onClick={() => void cloud.run('resolve')}>{t('保留两份并继续')}</button>
      </SettingRow>}
      {!!cloud.result?.recovered?.length && <p className="settings-feedback" role="status">{t('已将已删除空间的并发编辑保留到默认空间的「恢复的文档」中。')}</p>}
      {cloud.error && <p className="settings-feedback form-error" role="alert">{t(cloud.error)}</p>}
      {errors.length > 0 && <p className="settings-feedback form-error" role="alert">{errors.map(error => t(error)).join('; ')}</p>}
    </div>}
  </>
}
