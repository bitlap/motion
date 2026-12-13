import { useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { Modal } from '../../ui/primitives'

// 插入入口共用已有块类型，取消选择时不创建空块或产生撤销记录。
export function InsertBlockMenu<T extends string>({ items, pick, close }: {
  items: { kind: T; label: string; icon: LucideIcon; keywords: string }[]
  pick: (kind: T) => void; close: () => void
}) {
  const t = useTranslation()
  const [query, setQuery] = useState('')
  const matching = items.filter(item => `${item.label} ${t(item.label)} ${item.keywords}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  return <Modal title={t('插入内容')} presentation="sheet" fitContent close={close} className="insert-block-dialog">
    <input className="insert-search" type="search" aria-label={t('搜索块类型')} placeholder={t('搜索块类型')} value={query} onChange={event => setQuery(event.target.value)} />
    <div className="insert-block-grid">
      {matching.map(({ kind, label, icon: Icon }) => <button type="button" key={kind} onClick={() => pick(kind)}>
        <Icon size={20} aria-hidden="true" /><span>{t(label)}</span>
      </button>)}
    </div>
    {!matching.length && <p className="quiet-empty">{t('没有匹配的块')}</p>}
  </Modal>
}
