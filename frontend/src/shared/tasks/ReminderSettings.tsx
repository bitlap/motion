import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { notificationError, requestNotifications } from '../../platform/desktop/notifications'
import { ExtensionSwitch } from '../extensions/ExtensionSwitch'
import { useTranslation } from '../i18n'
import { SettingRow } from '../ui/SettingRow'
import { advances, type ReminderSettings } from './reminders'
import { setReminderSettings, useReminderSettings } from './useTaskReminders'

export function AdvanceOptions({ time }: { time?: string }) {
  const t = useTranslation()
  return advances.map(minutes => <option key={minutes} value={minutes}>
    {minutes === 0 ? time || t('到期时') : minutes === 1440 ? t('提前一天') :
      minutes === 60 ? t('提前一小时') : t('提前 {0} 分钟', minutes)}
  </option>)
}

export function TaskNotificationSettings({ blocked }: { blocked: boolean }) {
  const t = useTranslation()
  const settings = useReminderSettings()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState('')
  const disabled = blocked || asking
  function save(patch: Partial<ReminderSettings>) {
    try {
      setReminderSettings(patch)
      setError('')
    } catch {
      setError('无法保存设置')
    }
  }
  async function toggle(enabled: boolean) {
    if (!enabled) return save({ enabled })
    setAsking(true)
    try {
      await requestNotifications()
      save({ enabled })
    } catch (reason) {
      setError(notificationError(reason))
    } finally {
      setAsking(false)
    }
  }
  return <>
    <SettingRow label={t('待办提醒')} hint={t('在这台 Mac 上提醒所有空间中有截止日期的未完成待办。可在单条待办详情中调整。')}>
      <ExtensionSwitch name={t('待办提醒')} enabled={settings.enabled} disabled={disabled} change={toggle} />
    </SettingRow>
    {settings.enabled && <>
      <SettingRow label={t('有截止时间时')} htmlFor="task-advance">
        <div className="settings-select">
          <select id="task-advance" value={settings.advance} disabled={disabled}
            onChange={event => save({ advance: Number(event.currentTarget.value) })}>
            <AdvanceOptions />
          </select>
          <ChevronDown size={13} aria-hidden="true" />
        </div>
      </SettingRow>
      <SettingRow label={t('仅有日期时')} htmlFor="task-reminder-time">
        <input id="task-reminder-time" type="time" value={settings.time} disabled={disabled}
          onChange={event => { if (event.currentTarget.value) save({ time: event.currentTarget.value }) }} />
      </SettingRow>
      <SettingRow label={t('通知声音')}>
        <ExtensionSwitch name={t('通知声音')} enabled={settings.sound} disabled={disabled} change={sound => save({ sound })} />
      </SettingRow>
    </>}
    {error && <p className="settings-feedback form-error" role="alert">{t(error)}</p>}
  </>
}
