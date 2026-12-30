import { useRef, useState } from 'react'
import { Check, FilePlus2, Table2, TableProperties } from 'lucide-react'
import type { Page, PageType } from '../../data/model'
import { useTranslation } from '../../i18n'
import { Modal, PageGlyph } from '../../ui/primitives'
import { createTypedPage, documentTemplates, type DocumentTemplate } from './create-page'
import './create-panel.css'

const pageTypes = [
  { id: 'document', label: '文档', Icon: FilePlus2 },
  { id: 'sheet', label: '表格', Icon: Table2 },
  { id: 'database', label: '多维表格', Icon: TableProperties },
] as const

export function CreatePanel({ parentId, close, create }: {
  parentId: string | null
  close: () => void
  create: (page: Page) => void
}) {
  const t = useTranslation()
  const [title, setTitle] = useState('')
  const [type, setType] = useState<PageType>('document')
  const [template, select] = useState<DocumentTemplate>()
  const name = useRef<HTMLInputElement>(null)
  return <Modal className="create-page-dialog" title={parentId ? t('新建子页面') : t('新建页面')} close={close} initialFocus={name}>{dismiss =>
    <form className="form-stack" onSubmit={event => {
      event.preventDefault()
      create(createTypedPage(parentId, title.trim(), type, template))
    }}>
      <label>{t('页面名称')}<input ref={name} value={title} onChange={event => setTitle(event.target.value)}
        placeholder={t(template?.name ?? '未命名页面')} /></label>
      <div className="template-choices">
        {pageTypes.map(({ id, label, Icon }) => <button type="button" key={id} aria-pressed={type === id}
          onClick={() => {
            setType(id)
            if (id !== 'document') select(undefined)
          }}><Icon size={18} />{t(label)}</button>)}
      </div>
      {type === 'document' && <div className="document-templates" role="group" aria-label={t('文档模板')}>
        <div className="template-label">{t('文档模板（可选）')}</div>
        {documentTemplates.map(item => <button key={item.name} type="button" aria-pressed={item === template}
          title={item.sections.map(([heading]) => t(heading)).join(' · ')}
          onClick={() => select(item === template ? undefined : item)}>
          <span style={{ color: `var(--text-${item.color})` }}><PageGlyph icon={item.icon} /></span>
          {t(item.name)}
          {item === template && <Check size={14} aria-hidden="true" />}
        </button>)}
      </div>}
      <div className="modal-actions">
        <button type="button" className="soft-button" onClick={dismiss}>{t('取消')}</button>
        <button className="primary" type="submit">{t('创建页面')}</button>
      </div>
    </form>
  }</Modal>
}
