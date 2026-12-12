import { useState } from 'react'
import { ArrowUpRight, TableProperties } from 'lucide-react'
import { titleOf, type View, type Page } from '../data/model'
import { useTranslation } from '../i18n'
import { Modal } from '../ui/primitives'
import { DatabaseView } from './Database'
import type { ComponentProps } from 'react'

type ViewProps = ComponentProps<typeof DatabaseView>
const defaultView = { view: 'table' as View }

export function DatabaseBlock({ source, pages, select, create, view }: {
  source?: Page; pages: Page[]; select: (id: string) => void; create: (title: string) => Promise<string>;
  view?: Omit<ViewProps, 'database' | 'pages'>
}) {
  const t = useTranslation()
  const [picker, setPicker] = useState(false)
  const [choice, setChoice] = useState('')
  const [title, setTitle] = useState('')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const sources = pages.filter(page => page.database)
  const chosen = sources.find(page => page.id === choice)

  function openPicker() {
    setChoice(source?.id ?? sources[0]?.id ?? '')
    setTitle('')
    setFailed(false)
    setPicker(true)
  }

  return <section className="embedded-database">
    <header className="embedded-database-header">
      <TableProperties size={16} aria-hidden="true" />
      {source && view ? <>
        <button type="button" className="embedded-database-title" onClick={event => view.open(source.id, event)}>
          {titleOf(source)}<ArrowUpRight size={14} aria-hidden="true" />
        </button>
        <button type="button" className="tool-button" onClick={openPicker}>{t('更换多维表格')}</button>
      </> : <button type="button" className="tool-button" onClick={openPicker}>{t('选择多维表格')}</button>}
    </header>
    {source?.database && view && <DatabaseView key={source.id} {...view} database={source.database} pages={pages}
      settings={view.settings ?? defaultView} />}
    {picker && <Modal title={t('插入多维表格')} close={() => { if (!saving) setPicker(false) }}>
      <form className="form-stack" onSubmit={event => {
        event.preventDefault()
        if (chosen) { select(chosen.id); setPicker(false); return }
        setSaving(true)
        setFailed(false)
        void create(title.trim() || t('未命名多维表格')).then(id => {
          select(id)
          setPicker(false)
        }, () => setFailed(true)).finally(() => setSaving(false))
      }}>
        <label>{t('来源')}<select value={choice} disabled={saving} onChange={event => setChoice(event.target.value)}>
          <option value="">{t('新建多维表格')}</option>
          {sources.map(page => <option key={page.id} value={page.id}>{titleOf(page)}</option>)}
        </select></label>
        {!chosen && <label>{t('页面名称')}<input value={title} disabled={saving} onChange={event => setTitle(event.target.value)}
          placeholder={t('未命名多维表格')} /></label>}
        {failed && <p role="alert" className="form-error">{t('无法保存多维表格，请重试')}</p>}
        <div className="modal-actions">
          <button type="button" className="soft-button" disabled={saving} onClick={() => setPicker(false)}>{t('取消')}</button>
          <button type="submit" className="primary" disabled={saving}>{t('插入')}</button>
        </div>
      </form>
    </Modal>}
  </section>
}
