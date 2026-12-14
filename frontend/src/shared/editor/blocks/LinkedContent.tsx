import { ArrowUpRight, ChevronRight, Globe, Pencil } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from '../../i18n'
import { bookmarkLink } from '../../data/bookmark'

export function BookmarkCard({ text, description, edit }: { text: string; description: string; edit: () => void }) {
  const t = useTranslation()
  const link = bookmarkLink(text)
  if (!link) return null
  return <div className="document-bookmark">
    <a href={link.url.href} target="_blank" rel="noreferrer">
      <strong>{link.title}</strong>
      {description && <span>{description}</span>}
      <small><Globe size={13} />{link.url.hostname}<ArrowUpRight size={13} /></small>
    </a>
    <button type="button" className="icon-button" aria-label={t('编辑书签')} title={t('编辑书签')} onClick={edit}><Pencil size={14}/></button>
  </div>
}

export function Disclosure({ title, editing, finish, children }: { title: string; editing: boolean; finish: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const t = useTranslation()
  const expanded = editing || open
  return <div className="document-disclosure">
    <button type="button" aria-expanded={expanded} aria-label={expanded ? t('收起内容') : t('展开内容')}
      onMouseDown={event => event.preventDefault()} onClick={() => { if (editing) finish(); setOpen(!expanded) }}>
      <ChevronRight size={16} />
    </button>
    {expanded ? <div>{children}</div> : <button type="button" className="disclosure-title" onClick={() => setOpen(true)}>{title}</button>}
  </div>
}
