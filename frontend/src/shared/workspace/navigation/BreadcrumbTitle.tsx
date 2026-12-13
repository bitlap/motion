import { useLayoutEffect, useRef, useState } from 'react'
import { type Page } from '../../data/model'
import { useTranslation } from '../../i18n'
import { PageGlyph } from '../../ui/primitives'
import './breadcrumb-title.css'

type TitleEdit = { original: string; value: string; save: (value: string) => void }

export function BreadcrumbTitle({ page, rename, editIcon }: { page: Page; rename: (value: string) => void; editIcon: () => void }) {
  const t = useTranslation()
  const [draft, setDraft] = useState<string>()
  const pending = useRef<TitleEdit>(undefined)
  const placeholder = t('未命名页面')
  const value = draft ?? page.title

  function commit() {
    const edit = pending.current
    pending.current = undefined
    if (edit && edit.value !== edit.original) edit.save(edit.value)
  }

  // Keyboard or system navigation may unmount a focused field without firing blur.
  useLayoutEffect(() => () => commit(), [])

  return <>
    <button type="button" className="icon-button breadcrumb-page-icon" title={t('更改页面图标')}
      aria-label={t('更改页面图标')} onClick={editIcon}><PageGlyph icon={page.icon} size={16} /></button>
    <span className="breadcrumb-title-field">
      <span aria-hidden="true">{value || placeholder}</span>
      <input type="text" size={1} value={value} placeholder={placeholder} aria-label={t('页面标题')} title={t('编辑页面标题')}
        spellCheck={false} enterKeyHint="done" onFocus={event => event.currentTarget.select()}
        onChange={event => {
          const next = event.currentTarget.value
          if (!pending.current) pending.current = { original: page.title, value: next, save: rename }
          else pending.current.value = next
          setDraft(next)
        }}
        onBlur={() => { commit(); setDraft(undefined) }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || (event.key !== 'Enter' && event.key !== 'Escape')) return
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Escape') pending.current = undefined
          event.currentTarget.blur()
        }} />
    </span>
  </>
}
