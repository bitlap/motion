import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from '../i18n'

export function useExtensionTabs(name: string, items: string[], sync?: ReactNode, onSelect?: (index: number) => void) {
  const t = useTranslation()
  const labels = sync ? [...items, t('云同步')] : items
  const id = useId()
  const [tab, setTab] = useState(0)
  const select = (index: number) => {
    setTab(index)
    onSelect?.(index)
  }
  const tabs = (
    <div className="extension-tabs" role="tablist" aria-label={name}>
      {labels.map((label, index) => (
        <button
          key={index}
          type="button"
          role="tab"
          id={id + '-tab-' + index}
          aria-selected={index === tab}
          aria-controls={id + '-panel-' + index}
          tabIndex={index === tab ? 0 : -1}
          onClick={() => select(index)}
          onKeyDown={(event) => {
            const next = {
              ArrowLeft: (index + labels.length - 1) % labels.length,
              ArrowRight: (index + 1) % labels.length,
              Home: 0,
              End: labels.length - 1,
            }[event.key]
            if (next === undefined) return
            event.preventDefault()
            select(next)
            event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
          }}
        >
          {label}
        </button>
      ))}
    </div>
  )
  function pane(index: number) {
    return {
      id: id + '-panel-' + index,
      role: 'tabpanel',
      'aria-labelledby': id + '-tab-' + index,
      hidden: index !== tab,
    }
  }
  const showSync = !!sync && tab === labels.length - 1
  const syncPane = sync && <div {...pane(labels.length - 1)} className="extension-sync-pane">{showSync && sync}</div>
  return { tab, tabs, pane, showSync, syncPane }
}
