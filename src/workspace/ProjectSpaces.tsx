import { useEffect, useRef, useState } from 'react'
import { Check, ChevronsUpDown, Plus, Settings2, Trash2 } from 'lucide-react'
import { isPageIcon } from '../ui/icons'
import { defaultSpaceId, type ProjectSpace, type SpaceCatalog } from '../data/model'
import { Modal, PageGlyph } from '../ui/primitives'

export function SpaceIcon({ space }: { space: ProjectSpace }) {
  if (isPageIcon(space.icon)) return <span className="space-icon space-monogram"><PageGlyph icon={space.icon} size={16} /></span>
  return space.id === defaultSpaceId
    ? <img className="space-icon" src={`${import.meta.env.BASE_URL}motion.svg`} alt="" />
    : <span className="space-icon space-monogram" aria-hidden="true">{Array.from(space.name)[0]?.toLocaleUpperCase()}</span>
}

export function SpaceSwitcher({ catalog, busy, select, create, remove, settings }: {
  catalog: SpaceCatalog; busy: boolean; select: (id: string) => void; create: () => void; settings: () => void
  remove: (space: ProjectSpace) => void
}) {
  const current = catalog.spaces.find(space => space.id === catalog.activeId)!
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
    if (event.key === 'Escape' && open) {
      event.stopPropagation()
      closeMenu()
    }
  }}>
    <button ref={trigger} className="space-switcher-trigger" type="button" aria-label={`切换项目空间，当前为 ${current.name}`}
      aria-expanded={open} aria-controls={open ? 'project-spaces' : undefined} disabled={busy} onClick={() => setOpen(!open)}>
      <SpaceIcon space={current} /><strong>{current.name}</strong><ChevronsUpDown size={15} aria-hidden="true" />
    </button>
    {open && <div id="project-spaces" className="space-switcher-panel popover-enter" role="group" aria-label="项目空间">
      <div className="space-switcher-list">
        {catalog.spaces.map(space => <div className="space-switcher-row" key={space.id}>
          <button type="button" aria-current={space.id === current.id ? 'true' : undefined} onClick={() => {
            closeMenu()
            if (space.id !== current.id) select(space.id)
          }}><SpaceIcon space={space} /><span>{space.name}</span>{space.id === current.id && <Check size={15} aria-hidden="true" />}</button>
          {space.id !== defaultSpaceId && <button type="button" className="space-switcher-remove" title="删除项目空间"
            aria-label={`删除项目空间 ${space.name}`} onClick={() => { closeMenu(); remove(space) }}><Trash2 size={15} aria-hidden="true" /></button>}
        </div>)}
      </div>
      <div className="space-switcher-actions">
        <button type="button" onClick={() => { closeMenu(); settings() }}><Settings2 size={16} />项目空间设置</button>
        <button type="button" onClick={() => { closeMenu(); create() }}><Plus size={16} />新建项目空间</button>
      </div>
    </div>}
  </div>
}

export function DeleteSpacePanel({ space, close, remove, busy }: {
  space: ProjectSpace; close: () => void; remove: () => Promise<void>; busy: boolean
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState('')
  return <Modal title="删除项目空间" close={() => { if (!busy) close() }} initialFocus={cancel}>
    <p className="modal-description">删除本机的「{space.name}」？云端副本会保留。</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="modal-actions">
      <button ref={cancel} type="button" className="soft-button" disabled={busy} onClick={close}>取消</button>
      <button type="button" className="soft-button destructive-button" disabled={busy} onClick={async () => {
        setError('')
        try { await remove(); close() }
        catch (failure) { setError(failure instanceof Error ? failure.message : typeof failure === 'string' ? failure : '无法删除项目空间') }
      }}>{busy ? '正在删除…' : '删除空间'}</button>
    </div>
  </Modal>
}

export function NewSpacePanel({ close, create, busy }: { close: () => void; create: (name: string) => Promise<void>; busy: boolean }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const field = useRef<HTMLInputElement>(null)

  return <Modal title="新建项目空间" close={() => { if (!busy) close() }} initialFocus={field}>
    <form className="form-stack" onSubmit={async event => {
      event.preventDefault()
      if (!name.trim() || busy) return
      setError('')
      try { await create(name.trim()) }
      catch { setError('无法创建项目空间，请重试。') }
    }}>
      <label>空间名称<input ref={field} value={name} maxLength={60} disabled={busy} onChange={event => setName(event.target.value)} /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" className="soft-button" onClick={close} disabled={busy}>取消</button>
        <button type="submit" className="primary" disabled={!name.trim() || busy}>{busy ? '正在创建…' : '创建空间'}</button>
      </div>
    </form>
  </Modal>
}
