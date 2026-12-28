import { useState } from 'react'
import { Upload } from 'lucide-react'
import { useTranslation } from '../i18n'
import { Modal, PageGlyph } from '../ui/primitives'
import { ancestry, titleOf, type Page, type Block } from '../data/model'
import { reference } from './catalog'
import './files.css'

export default function FilePicker({ spaceNames, pages, local, choose, close }: {
  spaceNames?: Map<string,string>; pages: Page[]; local: () => void; choose: (block: Block) => void; close: () => void
}) {
  const t = useTranslation()
  const [query, setQuery] = useState('')
  const [fixed, setFixed] = useState(false)
  const items = pages.filter(p => p.fileKind && (!fixed || p.fileKind === 'file') && p.title.toLowerCase().includes(query.trim().toLowerCase()))
  const [limit, setLimit] = useState(60)
  return <Modal title={t('插入文件')} close={close}>
    <div className="sf-actions"><label><input type="checkbox" checked={fixed} onChange={e => setFixed(e.target.checked)} /> {t('固定当前版本')}</label>
      <button onClick={local}><Upload size={15} />{t('从本机选择')}</button></div>
    <input className="sf-input" value={query} placeholder={t('搜索文件或文件夹')} onChange={e => setQuery(e.target.value)} />
    <div className="sf-picker">{items.slice(0, limit).map(page => <button key={page.id} onClick={() => choose(reference(page, fixed))}>
      <PageGlyph icon={page.icon} size={16} />{[spaceNames?.get(page.id), ...ancestry(page.id, pages).map(titleOf)].filter(Boolean).join(' / ')}
    </button>)}
      {limit < items.length && <button onClick={() => setLimit(limit + 60)}>{t('显示更多')}</button>}
    </div>
  </Modal>
}
