import type { ReactNode } from 'react'

export function SettingRow({ label, htmlFor, description, children }: {
  label: string; htmlFor?: string; description?: ReactNode; children: ReactNode
}) {
  return <div className="settings-row">
    <div className="settings-row-copy">
      {htmlFor ? <label className="settings-row-label" htmlFor={htmlFor}>{label}</label>
        : <div className="settings-row-label">{label}</div>}
      {description && <div className="settings-row-description">{description}</div>}
    </div>
    {children}
  </div>
}
