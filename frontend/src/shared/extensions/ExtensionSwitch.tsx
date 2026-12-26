import { useTranslation } from '../i18n'

export function ExtensionSwitch({ name, enabled, disabled, change }: {
  name: string
  enabled: boolean
  disabled?: boolean
  change: (enabled: boolean) => void
}) {
  const t = useTranslation()
  return <label className="extension-option extension-switch">
    <input type="checkbox" role="switch" aria-label={name} title={enabled ? t('停用') : t('启用')}
      checked={enabled} disabled={disabled} onChange={event => change(event.currentTarget.checked)} />
  </label>
}
