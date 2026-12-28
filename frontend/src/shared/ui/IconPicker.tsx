import { useTranslation } from '../i18n'
import { useRef, useState, type ReactNode } from 'react'
import { ImagePlus, Search, Upload } from 'lucide-react'
import { iconGroups, icons, searchIcons, type PageIcon } from './icons'
import { Modal, PageGlyph } from './primitives'

export function IconPicker({ title, selected, close, choose, reset, cover }: {
  cover?: { preview: ReactNode; toggle: () => Promise<void>; upload: (file: File) => Promise<void> }
  title: string; selected?: PageIcon; close: () => void
  choose: (icon: PageIcon) => void | Promise<void>; reset?: () => void | Promise<void>
}) {
  const t = useTranslation()
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const upload = useRef<HTMLInputElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const keys = query.trim() ? searchIcons(query) : iconGroups.find(item => item.label === group)?.keys ?? searchIcons('')

  async function apply(update: () => void | Promise<void>, done?: () => void) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await update()
      done?.()
    } catch {
      setError(done ? t('无法保存图标，请重试。') : t('无法保存封面，请重试'))
    } finally {
      setBusy(false)
    }
  }

  return <Modal title={title} dismissDisabled={busy} close={close} wide presentation="sheet" fitContent className="icon-picker-dialog" initialFocus={search}>{dismiss => <>
    {cover && <div className="page-cover-actions">
      {cover.preview || <ImagePlus size={18} aria-hidden="true" />}
      <button type="button" className="soft-button" disabled={busy} onClick={() => upload.current?.click()}>
        <Upload size={14} />{t('上传封面')}
      </button>
      <input hidden ref={upload} type="file" accept="image/*" onChange={event => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        if (!file.type.startsWith('image/')) return setError(t('请选择图片文件'))
        if (file.size > 32 * 1024 ** 2) return setError(t('封面图片不能超过 32 MB'))
        void apply(async () => {
          const image = new Image()
          image.src = URL.createObjectURL(file)
          try { await image.decode() } finally { URL.revokeObjectURL(image.src) }
          await cover.upload(file)
        })
      }} />
      <button type="button" className="soft-button" disabled={busy} onClick={() => void apply(cover.toggle)}>
        {cover.preview ? t('移除封面') : t('添加封面')}
      </button>
    </div>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="search-field">
      <Search size={17} aria-hidden="true" />
      <input ref={search} type="search" aria-label={t('搜索图标')} placeholder={t('搜索图标')} value={query}
        onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && keys[0]) {
            event.preventDefault()
            void apply(() => choose(keys[0]), dismiss)
          }
        }} />
    </div>
    {!query.trim() && <div className="icon-categories" role="group" aria-label={t('图标分类')}>
      <button type="button" aria-pressed={!group} onClick={() => setGroup('')}>{t('全部')}</button>
      {iconGroups.map(category => <button key={category.label} type="button" aria-pressed={group === category.label}
        onClick={() => setGroup(category.label)}>{t(category.label)}</button>)}
    </div>}
    <div className="icon-grid" role="group" aria-label={t('可选图标')}>
      {keys.map(icon => {
        const [, label] = icons[icon]
        return <button type="button" key={icon} title={t(label)} aria-label={t(label)} aria-pressed={icon === selected} disabled={busy}
          onClick={() => void apply(() => choose(icon), dismiss)}><PageGlyph icon={icon} size={20} /></button>
      })}
    </div>
    {!keys.length && <p className="quiet-empty" role="status">{t('没找到匹配的图标')}</p>}
    {reset && <div className="modal-actions"><button type="button" className="soft-button" disabled={busy}
      onClick={() => void apply(reset, dismiss)}>{t('恢复默认图标')}</button></div>}
  </>}</Modal>
}
