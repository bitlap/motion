import { useState } from 'react'
import { CircleCheck, Cloud, CloudAlert, Eye, EyeOff, RefreshCw } from 'lucide-react'
import { checkCosAccess, cosError, revealCosSecrets, type CosConfig, type CosProfile } from './cos'
import { Modal } from '../ui/primitives'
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

  return <Modal title="腾讯云 COS" close={() => { if (!pending) close() }}>
    <form className="form-stack" autoComplete="off" onSubmit={event => {
      event.preventDefault()
      if (!pending) void run(async () => { await save(profile); close() })
    }}>
      <div className="cos-config-fields">
        <label>存储桶<input required spellCheck={false} value={profile.bucket} placeholder="my-bucket-1250000000"
          onChange={event => field('bucket', event.target.value)} /></label>
        <label>地域<input required spellCheck={false} value={profile.region} placeholder="ap-guangzhou"
          onChange={event => field('region', event.target.value)} /></label>
      </div>
      <label>目录前缀<input spellCheck={false} value={profile.prefix} placeholder="motion"
        onChange={event => field('prefix', event.target.value)} /></label>
      <label>SecretId<input required={!config || hasCredentialInput} autoComplete="off" spellCheck={false}
        placeholder={masked} value={stored && showSecrets ? revealed?.secretId ?? '' : profile.secretId}
        onChange={event => field('secretId', event.target.value)} /></label>
      <div className="cos-secret-field">
        <label htmlFor="cos-secret-key">SecretKey</label>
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
      </div>
      <label>临时令牌（可选）<input type="password" autoComplete="new-password" value={profile.token}
        onChange={event => field('token', event.target.value)} /></label>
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

export function CloudSyncSettings({ cloud, configure }: { cloud: CloudSync; configure: () => void }) {
  const conflicts = cloud.result?.conflicts ?? []
  const errors = cloud.result?.errors ?? []
  const hasResult = !!cloud.result && !conflicts.length && !errors.length && !cloud.error

  return <section className="settings-section">
    <h3>云同步</h3>
    <div className="settings-row">
      <Cloud size={18} aria-hidden="true" />
      <div className="cos-target"><strong>腾讯云 COS</strong><small>{cloud.config?.bucket ?? '未配置'}</small></div>
      <button type="button" className="soft-button" disabled={cloud.busy} onClick={configure}>{cloud.config ? '编辑配置' : '配置 COS'}</button>
    </div>
    {cloud.config && <>
      <label className="settings-row settings-toggle">
        <span>自动同步项目空间</span>
        <input type="checkbox" checked={cloud.automatic} onChange={event => cloud.setAutomatic(event.target.checked)} />
      </label>
      <div className="settings-actions">
        <button type="button" className="soft-button" disabled={cloud.busy} onClick={() => void cloud.run()}>
          <RefreshCw size={15} />{cloud.busy ? '正在同步…' : '立即同步'}
        </button>
        {conflicts.length > 0 && <button type="button" className="primary" disabled={cloud.busy}
          onClick={() => void cloud.run('resolve')}>保留两份并继续</button>}
      </div>
      {conflicts.length > 0 && <p role="status">本机与云端都有改动，已暂停这些空间的同步：{conflicts.join('、')}。</p>}
      {cloud.error && <p className="form-error" role="alert">{cloud.error}</p>}
      {errors.length > 0 && <p className="form-error" role="alert">{errors.join('；')}</p>}
      {cloud.pending && !cloud.busy && !conflicts.length && !errors.length && !cloud.error && <p role="status">
        等待同步{cloud.lastSync && ` · 上次同步 ${new Date(cloud.lastSync).toLocaleTimeString()}`}
      </p>}
      {!cloud.pending && hasResult && !cloud.busy && <p role="status">
        {cloud.result!.uploaded || cloud.result!.downloaded
          ? `同步完成 · 上传 ${cloud.result!.uploaded} 个版本，更新 ${cloud.result!.downloaded} 个本地空间`
          : '已是最新版本'}
        {cloud.lastSync && ` · ${new Date(cloud.lastSync).toLocaleTimeString()}`}
      </p>}
    </>}
  </section>
}
