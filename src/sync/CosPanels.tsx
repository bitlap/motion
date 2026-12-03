import { useState } from 'react'
import { CircleCheck, Cloud, CloudAlert, Eye, EyeOff, RefreshCw } from 'lucide-react'
import { checkCosAccess, cosError, revealCosSecrets, type CosConfig, type CosProfile } from './cos'
import { Modal } from '../ui/primitives'
import { SettingRow } from '../ui/SettingRow'
import type { CloudSync } from './useCloudSync'

export function CloudSyncStatus({ cloud, open }: { cloud: CloudSync; open: () => void }) {
  const status = cloud.busy ? { state: 'busy', label: '同步中', Icon: RefreshCw }
    : !cloud.config ? { state: 'setup', label: '配置云同步', Icon: Cloud }
    : cloud.error || cloud.result?.errors.length ? { state: 'error', label: '同步失败', Icon: CloudAlert }
    : cloud.result?.conflicts.length ? { state: 'error', label: '同步冲突', Icon: CloudAlert }
    : cloud.pending ? { state: 'idle', label: '待同步', Icon: Cloud }
    : { state: 'success', label: '已同步', Icon: CircleCheck }
  const title = [status.label, cloud.lastSync && `上次同步 ${new Date(cloud.lastSync).toLocaleTimeString()}`].filter(Boolean).join('\n')

  return <button type="button" className="cloud-sync-status" data-state={status.state} title={title}
    aria-label={cloud.config ? `${status.label}，打开云同步设置` : status.label} onClick={open}>
    <status.Icon size={16} aria-hidden="true" /><span>{status.label}</span>
  </button>
}

export function CosSettingsPanel({ config, loadError, close, save, disconnect }: {
  config: CosConfig | null; loadError?: string; close: () => void
  save: (profile: CosProfile) => Promise<void>; disconnect: () => Promise<void>
}) {
  const [profile, setProfile] = useState<CosProfile>(() => ({
    bucket: '', region: '', prefix: 'motion', ...config,
    secretId: '', secretKey: '', token: '',
  }))
  const [pending, setPending] = useState(false)
  const [showSecrets, setShowSecrets] = useState(false)
  const [revealed, setRevealed] = useState<Pick<CosProfile, 'secretId' | 'secretKey'>>()
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>()
  const savedTarget = config && profile.bucket === config.bucket && profile.region === config.region && profile.prefix === config.prefix
  const hasCredentialInput = !!(profile.secretId || profile.secretKey || profile.token)
  const stored = !!config && !hasCredentialInput
  const masked = stored ? '••••••••••••' : undefined
  const eyeLabel = showSecrets ? '隐藏密钥' : '显示密钥'

  function field(key: 'bucket' | 'region' | 'prefix' | 'secretId' | 'secretKey' | 'token', value: string) {
    const existingPair = key === 'secretId' || key === 'secretKey' ? revealed : undefined
    setProfile(previous => ({ ...previous, ...existingPair, [key]: value }))
    if (existingPair) setRevealed(undefined)
    setFeedback(undefined)
  }

  async function run(action: () => Promise<void>) {
    setPending(true)
    setFeedback(undefined)
    try { await action() }
    catch (error) { setFeedback({ text: cosError(error, 'COS 操作失败，请重试'), error: true }) }
    finally { setPending(false) }
  }

  function toggleSecrets() {
    if (showSecrets) {
      setRevealed(undefined)
      setShowSecrets(false)
    } else if (stored && config) {
      void run(async () => {
        setRevealed(await revealCosSecrets(config))
        setShowSecrets(true)
      })
    } else {
      setShowSecrets(true)
    }
  }

  return <Modal title="腾讯云 COS" close={() => { if (!pending) close() }} className="cos-config-dialog">
    <form className="form-stack cos-config-form" autoComplete="off" onSubmit={event => {
      event.preventDefault()
      if (!pending) void run(async () => { await save(profile); close() })
    }}>
      <SettingRow label="存储桶" htmlFor="cos-bucket">
        <input id="cos-bucket" required spellCheck={false} value={profile.bucket} placeholder="my-bucket-1250000000"
          onChange={event => field('bucket', event.target.value)} />
      </SettingRow>
      <SettingRow label="地域" htmlFor="cos-region">
        <input id="cos-region" required spellCheck={false} value={profile.region} placeholder="ap-guangzhou"
          onChange={event => field('region', event.target.value)} />
      </SettingRow>
      <SettingRow label="目录前缀" htmlFor="cos-prefix">
        <input id="cos-prefix" spellCheck={false} value={profile.prefix} placeholder="motion"
          onChange={event => field('prefix', event.target.value)} />
      </SettingRow>
      <SettingRow label="SecretId" htmlFor="cos-secret-id">
        <input id="cos-secret-id" required={!config || hasCredentialInput} autoComplete="off" spellCheck={false}
          placeholder={masked} value={stored && showSecrets ? revealed?.secretId ?? '' : profile.secretId}
          onChange={event => field('secretId', event.target.value)} />
      </SettingRow>
      <SettingRow label="SecretKey" htmlFor="cos-secret-key">
        <div className="cos-secret-input">
          <input id="cos-secret-key" required={!config || hasCredentialInput} type={showSecrets ? 'text' : 'password'}
            autoComplete="new-password" spellCheck={false} placeholder={masked}
            value={stored && showSecrets ? revealed?.secretKey ?? '' : profile.secretKey}
            onChange={event => field('secretKey', event.target.value)} />
          <button type="button" className="icon-button" title={eyeLabel} aria-label={eyeLabel}
            aria-controls="cos-secret-key" disabled={pending} onClick={toggleSecrets}>
            {showSecrets ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
          </button>
        </div>
      </SettingRow>
      <SettingRow label="临时令牌（可选）" htmlFor="cos-token">
        <input id="cos-token" type="password" autoComplete="new-password" value={profile.token}
          onChange={event => field('token', event.target.value)} />
      </SettingRow>
      <p className="cos-feedback">访问密钥仅在本次运行期间有效。</p>
      {feedback ? <p className={feedback.error ? 'form-error' : 'cos-feedback'} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>
        : loadError && <p className="form-error" role="alert">{loadError}</p>}
      <div className="modal-actions cos-config-actions">
        {(config || loadError) && <button type="button" className="soft-button" disabled={pending}
          onClick={() => void run(async () => { await disconnect(); close() })}>断开配置</button>}
        {savedTarget && !hasCredentialInput && <button type="button" className="soft-button" disabled={pending}
          onClick={() => void run(async () => {
            await checkCosAccess(config)
            setFeedback({ text: '可以读取 COS 同步目录。' })
          })}>检查读取权限</button>}
        <button type="submit" className="primary" disabled={pending}>保存配置</button>
      </div>
    </form>
  </Modal>
}

export function CloudSyncSettings({ cloud, configure, disabled }: { cloud: CloudSync; configure: () => void; disabled?: boolean }) {
  const { conflicts = [], errors = [], uploaded = 0, downloaded = 0 } = cloud.result ?? {}
  const time = cloud.lastSync ? new Date(cloud.lastSync).toLocaleTimeString() : ''
  const latest = uploaded || downloaded ? `上传 ${uploaded} 个版本，更新 ${downloaded} 个空间` : '已是最新版本'
  let state = time ? `${latest} · ${time}` : latest
  if (cloud.busy) state = '正在同步…'
  else if (conflicts.length) state = '有同步冲突'
  else if (cloud.error || errors.length) state = '同步失败'
  else if (cloud.pending) state = time ? `待同步 · 上次同步 ${time}` : '待同步'

  return <section className="settings-section">
    <h3>云同步</h3>
    <SettingRow label="腾讯云 COS" description={<span className="settings-value" title={cloud.config?.bucket}>{cloud.config?.bucket ?? '未配置'}</span>}>
      <button type="button" className="soft-button" disabled={cloud.busy || disabled} onClick={configure}>{cloud.config ? '编辑配置' : '配置 COS'}</button>
    </SettingRow>
    {cloud.config && <>
      <SettingRow label="自动同步" htmlFor="settings-auto-sync">
        <input id="settings-auto-sync" className="settings-switch" type="checkbox" role="switch" disabled={disabled}
          checked={cloud.automatic} onChange={event => cloud.setAutomatic(event.target.checked)} />
      </SettingRow>
      <SettingRow label="手动同步" description={<span role="status">{state}</span>}>
        <button type="button" className="soft-button" disabled={cloud.busy || disabled} onClick={() => void cloud.run()}>
          <RefreshCw size={15} />{cloud.busy ? '正在同步…' : '立即同步'}
        </button>
      </SettingRow>
      {conflicts.length > 0 && <SettingRow label="同步冲突" description={<span role="status">本机与云端都有改动，已暂停同步 {conflicts.join('、')}。</span>}>
        <button type="button" className="primary" disabled={cloud.busy || disabled}
          onClick={() => void cloud.run('resolve')}>保留两份并继续</button>
      </SettingRow>}
      {cloud.error && <p className="settings-feedback form-error" role="alert">{cloud.error}</p>}
      {errors.length > 0 && <p className="settings-feedback form-error" role="alert">{errors.join('；')}</p>}
    </>}
  </section>
}
