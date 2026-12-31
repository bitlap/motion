import { useState } from 'react'
import { isMacDesktop } from '../../../platform/runtime'
import { useTranslation, getLocale } from '../../i18n'
import { storageTarget } from '../../sync/objectStorage'
import { fileSize } from '../../files/parts'
import type { CloudSync } from '../../sync/useCloudSync'
import type { ExtensionId } from '../preferences'
import { ExtensionSwitch } from '../ExtensionSwitch'
import './sync.css'

function Password({ cloud }: { cloud: CloudSync }) {
  const t = useTranslation()
  const [value, set] = useState('')
  const [again, confirm] = useState('')
  const first = !cloud.extensions.reports.clipboard?.time
  const mismatch = first && again !== value
  return (
    <div className="extension-pass">
      <small>{t('首次使用请设置同步口令，其他设备输入相同口令。重启后需重新解锁。')}</small>
      <input
        aria-label={t('同步口令')}
        placeholder={t('同步口令')}
        type="password"
        autoComplete="off"
        value={value}
        onChange={(e) => set(e.target.value)}
      />
      {first && (
        <input
          aria-label={t('确认口令')}
          placeholder={t('确认口令')}
          type="password"
          autoComplete="off"
          value={again}
          onChange={(e) => confirm(e.target.value)}
        />
      )}
      <button
        type="button"
        className="soft-button"
        disabled={cloud.busy || cloud.paused || cloud.changingTarget || !value.trim() || mismatch}
        onClick={() => void cloud.run('clipboard', value)}
      >
        {t('解锁并同步')}
      </button>
      {mismatch && again && <small role="alert">{t('两次输入的口令不一致')}</small>}
    </div>
  )
}

export function ExtensionControls({
  cloud,
  plugin,
  details,
  open,
}: {
  cloud: CloudSync
  plugin?: ExtensionId
  details?: boolean
  open?: () => void
}) {
  const t = useTranslation()
  const ext = cloud.extensions
  if (!isMacDesktop || !ext) return null
  const { prefs, active, reports, locked } = ext
  const disabled = cloud.busy || cloud.changingTarget || !cloud.config
  const names = { calendar: t('日历偏好'), clipboard: t('剪贴板收藏') }
  return (
    <div className="extension-sync">
      {!plugin && (
        <div className="extension-sync-line">
          <strong>{t('扩展同步')}</strong>
          {!cloud.config && <small>{t('未配置云同步')}</small>}
          <ExtensionSwitch
            name={t('扩展同步')}
            enabled={prefs.enabled}
            disabled={disabled}
            change={(v) => ext.change('enabled', v)}
          />
        </div>
      )}
      {(plugin ? [plugin] : (['calendar', 'clipboard'] as const)).map((id) => {
        if (!plugin && !details && !prefs.enabled) return null
        const stat = reports[id]
        const on = prefs.enabled && prefs[id]
        const needsKey = locked && id === 'clipboard'
        const status = !on
          ? t('已停用')
          : active === id
            ? t('同步中')
            : needsKey
              ? t('待解锁')
              : cloud.paused
                ? t('已暂停')
                : stat?.error
                  ? t('同步失败')
                  : stat?.time
                    ? cloud.config?.provider === 'icloud'
                      ? t('已写入 iCloud')
                      : t('已同步')
                    : t('待同步')
        return (
          <div key={id} className="extension-sync-item">
            <div className="extension-sync-line">
              <span>{names[id]}</span>
              <small>{plugin && !cloud.config ? t('未配置云同步') : status}</small>
              {plugin && open && (
                <button type="button" className="soft-button" onClick={open}>
                  {t('同步管理')}
                </button>
              )}
              {details && on && !needsKey && (
                <>
                  {id === 'clipboard' && (
                    <button type="button" className="soft-button" disabled={disabled} onClick={ext.lock}>
                      {t('锁定')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="soft-button"
                    disabled={disabled || cloud.paused}
                    onClick={() => void cloud.run(id)}
                  >
                    {stat?.error ? t('重试') : t('立即同步')}
                  </button>
                </>
              )}
              <ExtensionSwitch
                name={names[id]}
                enabled={on}
                disabled={disabled || !prefs.enabled}
                change={(v) => ext.change(id, v)}
              />
            </div>
            {plugin && cloud.config && !prefs.enabled && <small>{t('请先在同步管理中开启扩展同步')}</small>}
            {details && (
              <small>
                {id === 'calendar' ? t('日期、时间格式、农历与节假日等偏好') : t('收藏内容、图片和分组 · 端到端加密')}
              </small>
            )}
            {details && !!stat?.time && (
              <small>
                {t('上次同步 {0}', new Date(stat.time).toLocaleString(getLocale()))} · {t('{0} 项', stat.count ?? 0)} ·{' '}
                {fileSize(stat.size ?? 0)}
              </small>
            )}
            {on && stat?.error && <small role="alert">{t(stat.error)}</small>}
            {needsKey && <Password key={cloud.config && storageTarget(cloud.config)} cloud={cloud} />}
          </div>
        )
      })}
      {ext.notice && <small role="alert">{t(ext.notice)}</small>}
    </div>
  )
}
