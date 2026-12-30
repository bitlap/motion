import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Copy, Eye, EyeOff, ExternalLink, RefreshCw } from 'lucide-react'
import { useTranslation } from '../../shared/i18n'
import { writeClipboardText } from '../../shared/ui/clipboard'
import { SettingRow } from '../../shared/ui/SettingRow'
import { ExtensionSwitch } from '../../shared/extensions/ExtensionSwitch'
import '../../shared/extensions/extensions.css'
import './web-access.css'

type Config = { enabled: boolean; port: number; lan: boolean }
type Status = {
  config: Config; local: string; lan?: string; qr?: string; fingerprint?: string; password: string
  devices: { id: string; agent: string; address: string }[]
}
const service = (action: string, config?: Config, device?: string) =>
  invoke<Status>('web_service', { action, config, device })

export function WebAccess() {
  const t = useTranslation()
  const [status, setStatus] = useState<Status>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reveal, setReveal] = useState(false)
  const [copied, setCopied] = useState(false)
  const enabled = !!status?.config.enabled
  const port = useRef<HTMLInputElement>(null)
  const pendingPort = useRef(Promise.resolve())
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1800)
    return () => clearTimeout(timer)
  }, [copied])
  useEffect(() => {
    let live = true
    const refresh = () => service('status').then(result => {
      if (live) setStatus(result)
    }).catch(() => { if (live) setError(t('无法获取服务状态')) })
    if (!busy) void refresh()
    const timer = enabled && !busy ? window.setInterval(refresh, 4000) : undefined
    return () => { live = false; clearInterval(timer) }
  }, [enabled, busy, t])

  async function run(action: string, config?: Config, device?: string) {
    setBusy(true)
    setError('')
    setCopied(false)
    try {
      await pendingPort.current
      setStatus(await service(action, config, device))
      if (action === 'configure' || action === 'rotate') setReveal(false)
    } catch (e) { setError(t(String(e))) }
    finally { setBusy(false) }
  }
  if (!status) return error ? <div role="alert">{error}</div> : null
  const { config, local, lan, password, devices, qr, fingerprint } = status
  const size = qr?.split(' ', 1)[0]
  function configure(update: Partial<Config>) {
    const input = port.current
    if (!input) return
    if (!input.value || !input.validity.valid) {
      setError(t('端口范围为 1024–65535'))
      return
    }
    void run('configure', { ...config, port: input.valueAsNumber, ...update })
  }

  function savePort() {
    const input = port.current
    if (!input || enabled || busy) return
    if (!input.value || !input.validity.valid) {
      setError(t('端口范围为 1024–65535'))
      return
    }
    setError('')
    const next = input.valueAsNumber
    if (next === config.port) return
    // 失焦后可能马上点击开关。按顺序提交，避免禁用开关吞掉第一次点击。
    pendingPort.current = pendingPort.current.then(async () => {
      try { setStatus(await service('configure', { ...config, port: next })) }
      catch (e) { setError(t(String(e))) }
    })
  }
  return <div className="web-access">
    <SettingRow label={t('Web 访问')} description={enabled
      ? <button type="button" className="web-local" title={t('在浏览器中打开')} disabled={busy} onClick={() => void run('open')}>
        {local}<ExternalLink size={13} /></button>
      : t('通过浏览器访问这台电脑上的资料库')}>
      <div className="web-controls">
        <label htmlFor="web-port">{t('端口')}</label>
        <input id="web-port" ref={port} type="number" min="1024" max="65535" required
          defaultValue={config.port} disabled={enabled || busy} onBlur={savePort}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault()
              event.currentTarget.blur()
            }
          }} />
        <ExtensionSwitch name={t('Web 访问')} enabled={enabled} disabled={busy} change={enabled => configure({ enabled })} />
      </div>
    </SettingRow>
    {error && <div className="form-error" role="alert">{error}</div>}
    {enabled && <>
      <SettingRow label={t('访问密码')} description={t('重启服务或重置密码后，所有设备需重新连接。')}>
        <div className="web-actions">
          <code>{reveal ? password : '••••••••••••'}</code>
          <button title={reveal ? t('隐藏密码') : t('显示密码')} onClick={() => setReveal(!reveal)}>
            {reveal ? <EyeOff size={15} /> : <Eye size={15} />}</button>
          <button title={t('复制密码')} onClick={() => {
            void writeClipboardText(password).then(() => setCopied(true)).catch(() => setError(t('复制失败')))
          }}>{copied ? t('已复制') : <Copy size={15} />}</button>
          <button title={t('重置密码并断开所有设备')} disabled={busy} onClick={() => void run('rotate')}><RefreshCw size={14} /></button>
        </div>
      </SettingRow>
      {lan && <SettingRow label={t('局域网地址')} description={<>
        <div>{lan}</div>{t('使用临时自签名证书，连接前请核对 SHA-256 指纹。')}
        <code className="web-fingerprint">{fingerprint}</code>
      </>}>
        {qr && size && <svg width="112" height="112" aria-label={t('局域网地址')} viewBox={'0 0 ' + size + ' ' + size} shapeRendering="crispEdges">
          <rect width="100%" height="100%" fill="white"/><path fill="black" d={qr.slice(size.length + 1)} />
        </svg>}
      </SettingRow>}
      <SettingRow label={t('已授权设备')}><span className="settings-value">{devices.length}</span></SettingRow>
      {devices.map(device => <SettingRow key={device.id} label={device.address} description={device.agent}>
        <button className="soft-button" disabled={busy} onClick={() => void run('revoke', undefined, device.id)}>{t('撤销授权')}</button>
      </SettingRow>)}
    </>}
    <details>
      <summary>{t('访问范围')}</summary>
      <SettingRow label={t('允许局域网访问')} description={t('仅在可信网络开启。登录后可读写所有项目空间。')}>
        <ExtensionSwitch name={t('允许局域网访问')} enabled={config.lan} disabled={busy || enabled} change={lan => configure({ lan })} />
      </SettingRow>
    </details>
  </div>
}
