import { hosted } from '../../../platform/web/client'
import { useTranslation } from '../../i18n'
import { useEffect, useRef, useState } from 'react'
import { Check, ChevronsUpDown, Pencil, Plus, Trash2 } from 'lucide-react'
import { IconPicker } from '../../ui/IconPicker'
import { isPageIcon, type PageIcon } from '../../ui/icons'
import { defaultSpaceId, isDefaultSpaceName, type ProjectSpace, type SpaceCatalog, type SpaceDetails } from '../../data/model'
import { Modal, PageGlyph } from '../../ui/primitives'

export function SpaceIcon({ space }: { space: ProjectSpace }) {
  if (isPageIcon(space.icon)) return <span className="space-icon space-monogram"><PageGlyph icon={space.icon} size={16} /></span>
  return space.id === defaultSpaceId
    ? <img className="space-icon" src={`${import.meta.env.BASE_URL}motion.svg`} alt="" />
    : <span className="space-icon space-monogram" aria-hidden="true">{Array.from(space.name)[0]?.toLocaleUpperCase()}</span>
}

export function SpaceSwitcher({ catalog, busy, select, create, edit, remove }: {
  catalog: SpaceCatalog; busy: boolean; select: (id: string) => void; create: () => void; edit: (space: ProjectSpace) => void
  remove: (space: ProjectSpace) => void
}) {
  const t = useTranslation()
  const current = catalog.spaces.find(space => space.id === catalog.activeId)!
  const nameOf = (space: ProjectSpace) => space.id === defaultSpaceId && isDefaultSpaceName(space.name) ? t('默认空间') : space.name
  const [open, setOpen] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  function closeMenu() {
    trigger.current?.focus()
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [open])

  return <div className="space-switcher" ref={container} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }} onKeyDown={event => {
    if (event.key === 'Escape' && open && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
    }
  }}>
    <button ref={trigger} className="space-switcher-trigger" type="button" aria-label={t('切换项目空间，当前为 {0}', nameOf(current))}
      aria-expanded={open} aria-controls={open ? 'project-spaces' : undefined} disabled={busy} onClick={() => setOpen(!open)}>
      <SpaceIcon space={current} /><strong>{nameOf(current)}</strong><ChevronsUpDown size={15} aria-hidden="true" />
    </button>
    <button type="button" className="space-management-trigger" onClick={() => setOpen(!open)} aria-expanded={open}>
      {t('切换或管理空间')}
    </button>
    {open && <div id="project-spaces" className="space-switcher-panel popover-enter" role="group" aria-label={t('项目空间')}>
      <div className="space-switcher-list">
        {catalog.spaces.map(space => <div className="space-switcher-row" key={space.id}>
          <button type="button" aria-current={space.id === current.id ? 'true' : undefined} onClick={() => {
            closeMenu()
            if (space.id !== current.id) select(space.id)
          }}><SpaceIcon space={space} /><span>{nameOf(space)}</span>{space.id === current.id && <Check size={15} aria-hidden="true" />}</button>
          {!hosted && <button type="button" className="space-switcher-edit" title={t('编辑项目空间')}
            aria-label={t('编辑项目空间 {0}', space.name)} onClick={() => { closeMenu(); edit(space) }}><Pencil size={14} aria-hidden="true" /></button>}
          {!hosted && space.id !== defaultSpaceId && <button type="button" className="space-switcher-remove" title={t('删除项目空间')}
            aria-label={t('删除项目空间 {0}', space.name)} onClick={() => { closeMenu(); remove(space) }}><Trash2 size={15} aria-hidden="true" /></button>}
        </div>)}
      </div>
      {!hosted && <div className="space-switcher-actions">
        <button type="button" onClick={() => { closeMenu(); create() }}><Plus size={16} />{t('新建项目空间')}</button>
      </div>}
    </div>}
  </div>
}

export function DeleteSpacePanel({ space, close, remove, busy }: {
  space: ProjectSpace; close: () => void; remove: () => Promise<void>; busy: boolean
}) {
  const t = useTranslation()
  const cancel = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [deleting, setDeleting] = useState(false)
  const pending = busy || deleting
  const confirmed = space.id !== defaultSpaceId && confirmation === space.name
  useEffect(() => { setConfirmation(''); setError('') }, [space.id, space.name])
  return <Modal presentation="sheet" fitContent title={t('删除项目空间')} dismissDisabled={pending} close={close} initialFocus={cancel}>{dismiss => <>
    <form className="form-stack" onSubmit={async event => {
      event.preventDefault()
      if (pending || !confirmed) return
      setDeleting(true)
      setError('')
      try { await remove(); dismiss() }
      catch (failure) { setError(failure instanceof Error ? failure.message : typeof failure === 'string' ? failure : t('无法删除项目空间')) }
      finally { setDeleting(false) }
    }}>
      <p className="modal-description">{t('将永久删除「{0}」及其中的所有页面和回收站内容，无法恢复。删除操作会同步到当前及以后连接的同步源和其他设备；并发编辑会保留到默认空间的「恢复的文档」中。', space.name)}</p>
      <p className="modal-description">{t('此操作无法恢复。请输入「{0}」确认删除。', space.name)}</p>
      <label>{t('工作空间名称')}<input value={confirmation} disabled={pending || space.id === defaultSpaceId}
        autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={event => setConfirmation(event.target.value)} /></label>
      {error && <p className="form-error" role="alert">{t(error)}</p>}
      <div className="modal-actions">
        <button ref={cancel} type="button" className="soft-button" disabled={pending} onClick={dismiss}>{t('取消')}</button>
        <button type="submit" className="soft-button destructive-button" disabled={pending || !confirmed}>{pending ? t('正在删除…') : t('删除空间')}</button>
      </div>
    </form>
  </>}</Modal>
}

export function SpaceEditor({ space, close, save, busy }: {
  space?: ProjectSpace; close: () => void; save: (details: SpaceDetails) => Promise<void>; busy: boolean
}) {
  const t = useTranslation()
  const [name, setName] = useState(space?.name ?? '')
  const [icon, setIcon] = useState<PageIcon | undefined>(space?.icon)
  const [picking, setPicking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const pending = busy || saving
  const trimmedName = name.trim()
  const canSave = !!trimmedName && (!space || trimmedName !== space.name || icon !== space.icon)
  const iconName = trimmedName || space?.name || t('新建空间')

  return <>
    <Modal title={space ? t('编辑项目空间') : t('新建项目空间')} dismissDisabled={pending} close={close} initialFocus={field}>{dismiss => <>
      <form className="form-stack" onSubmit={async event => {
        event.preventDefault()
        if (!canSave || pending) return
        setSaving(true)
        setError('')
        try {
          await save({ name: trimmedName, icon })
          dismiss()
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : typeof failure === 'string' ? failure : t('无法保存项目空间，请重试。'))
        } finally { setSaving(false) }
      }}>
        <div className="space-editor-fields">
          <button type="button" className="space-editor-icon" title={t('更改空间图标')} aria-label={t('更改空间图标')}
            disabled={pending} onClick={() => setPicking(true)}>
            <SpaceIcon space={{ id: space?.id ?? '', name: iconName, icon }} />
          </button>
          <label>{t('空间名称')}<input ref={field} value={name} maxLength={60} disabled={pending} onChange={event => setName(event.target.value)} /></label>
        </div>
        {error && <p className="form-error" role="alert">{t(error)}</p>}
        <div className="modal-actions">
          <button type="button" className="soft-button" onClick={dismiss} disabled={pending}>{t('取消')}</button>
          <button type="submit" className="primary" disabled={!canSave || pending}>
            {pending ? t('正在保存…') : space ? t('保存') : t('创建空间')}
          </button>
        </div>
      </form>
    </>}</Modal>
    {picking && <IconPicker title={t('更改空间图标')} selected={icon} close={() => setPicking(false)}
      choose={setIcon} reset={icon ? () => setIcon(undefined) : undefined} />}
  </>
}
