import { useState } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from '../i18n'

export function Shortcut({ shortcut, save }: { shortcut: string; save: (value: string) => void }) {
  const t = useTranslation()
  const [recording, record] = useState(false)
  const keys = shortcut
    .replace('Super+', '⌘')
    .replace('Alt+', '⌥')
    .replace('Control+', '⌃')
    .replace('Shift+', '⇧')
    .replace(/Key|Digit/, '')
  return (
    <div className="clip-shortcut">
      <button
        className="soft-button"
        onClick={(e) => {
          e.currentTarget.focus()
          record(true)
        }}
        onBlur={() => record(false)}
        onKeyDown={(e) => {
          if (!recording || e.key === 'Tab') return
          e.preventDefault()
          e.stopPropagation()
          if (e.key === 'Backspace' || e.key === 'Delete') {
            save('')
            record(false)
            return
          }
          if (!e.ctrlKey && !e.metaKey && !e.altKey) return
          if (!/^(Key[A-Z]|Digit[0-9]|Space|F([1-9]|1[0-9]))$/.test(e.code)) return
          const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super']
          record(false)
          save([...mods.filter(Boolean), e.code].join('+'))
        }}
      >
        {recording ? t('请按组合键') : keys || t('未设置')}
      </button>
      {shortcut && (
        <button className="icon-button" title={t('清除快捷键')} onClick={() => save('')}>
          <X size={15} />
        </button>
      )}
    </div>
  )
}
