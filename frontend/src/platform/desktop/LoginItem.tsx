import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'
import { ExtensionSwitch } from '../../shared/extensions/ExtensionSwitch'
import { useTranslation } from '../../shared/i18n'
import { SettingRow } from '../../shared/ui/SettingRow'

type Status = 'enabled' | 'disabled' | 'approval' | 'unavailable'

export function LoginItem({ disabled }: { disabled: boolean }) {
  const t = useTranslation()
  const [status, setStatus] = useState<Status>()
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const request = useRef(0)
  const writing = useRef(false)

  useEffect(() => {
    // 用户可能刚在系统设置中修改了登录项，返回时重新读取，忽略过期响应。
    const refresh = async () => {
      if (writing.current) return
      const id = ++request.current
      try {
        const actual = await invoke<Status>('login_item')
        if (id === request.current) {
          setStatus(actual)
          setFailed(false)
        }
      } catch { if (id === request.current) setFailed(true) }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    return () => {
      request.current++
      window.removeEventListener('focus', refresh)
    }
  }, [])

  async function change(enabled: boolean) {
    request.current++
    writing.current = true
    setSaving(true)
    setFailed(false)
    try {
      const actual = await invoke<Status>('login_item', { enabled })
      setStatus(actual)
      setFailed(actual !== 'approval' && (actual === 'enabled') !== enabled)
    } catch { setFailed(true) }
    finally { writing.current = false; setSaving(false) }
  }

  const label = t('开机自动启动')
  const hint = status === 'unavailable' ? t('请在支持登录项的已安装桌面正式版中设置')
    : t('登录这台电脑时自动打开 Motion')
  return <SettingRow label={label} hint={hint} description={
    failed ? <span role="alert" className="form-error">{t('无法设置登录项，请检查系统设置')}</span>
      : status === 'approval' ? t('请在系统设置的「登录项」中允许 Motion') : null
  }>
    <ExtensionSwitch name={label} enabled={status === 'enabled'} disabled={disabled || saving || !status || status === 'unavailable'} change={change} />
  </SettingRow>
}
