import { useTranslation } from '../../i18n'
import { useEffect, useRef, useState } from 'react'
import { House } from 'lucide-react'
import { accessiblePages, ancestry, titleOf, type Page, type ProjectSpace, type Workspace } from '../../data/model'
import { Modal, PageGlyph } from '../../ui/primitives'

export function PageMovePanel({ moving, count, spaces, current, workspace, load, move, close }: {
  moving: Page[]; count: number; spaces: ProjectSpace[]; current: string; workspace: Workspace
  load: (id: string) => Promise<Workspace>; move: (spaceId: string, parentId: string | null) => Promise<void>; close: () => void
}) {
  const t = useTranslation()
  const [spaceId, setSpaceId] = useState(current)
  const [selection, setSelection] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<{ id: string; workspace?: Workspace; error?: string }>()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const select = useRef<HTMLSelectElement>(null)

  useEffect(() => {
    if (spaceId === current) return
    let live = true
    void load(spaceId).then(workspace => { if (live) setLoaded({ id: spaceId, workspace }) }, failure => {
      if (live) setLoaded({ id: spaceId, error: failure instanceof Error ? failure.message : t('无法打开目标空间') })
    })
    return () => { live = false }
  }, [current, load, spaceId])

  const target = spaceId === current ? workspace : loaded?.id === spaceId ? loaded.workspace : undefined
  const loadError = loaded?.id === spaceId ? loaded.error : undefined
  const message = error || loadError
  const pages = target ? accessiblePages(target.pages) : []
  const filter = query.trim().toLocaleLowerCase()
  const ids = new Set(moving.map(p => p.id))
  const destinations = pages.filter(item => !item.row && (moving[0].fileKind ? item.fileKind === 'folder' : !item.fileKind)).map(item => ({ item, chain: ancestry(item.id, pages) }))
    .filter(({ chain }) => spaceId !== current || !chain.some(item => ids.has(item.id)))
    .map(({ item, chain }) => ({ item, label: chain.map(titleOf).join(' / ') }))
  const canMove = !!target && (selection === null || destinations.some(({ item }) => item.id === selection))
    && (spaceId !== current || moving.some(page => selection !== page.parentId))

  async function confirmMove(done: () => void) {
    if (busy || !canMove) return
    setBusy(true)
    setError('')
    try { await move(spaceId, selection); done() }
    catch (failure) { setError(failure instanceof Error ? failure.message : typeof failure === 'string' ? failure : t('移动失败')) }
    finally { setBusy(false) }
  }

  return <Modal title={count > 1 ? t('移动 {0} 项', count) : t('移动「{0}」', titleOf(moving[0]))} dismissDisabled={busy} close={close} initialFocus={select}>{dismiss => <>
    <form className="form-stack" onSubmit={event => { event.preventDefault(); void confirmMove(dismiss) }}>
      <label>{t('项目空间')}<select ref={select} value={spaceId} disabled={busy} onChange={event => {
        setSpaceId(event.target.value); setSelection(null); setQuery(''); setError('')
      }}>{spaces.map(space => <option key={space.id} value={space.id}>{space.name}{space.id === current ? t('（当前）') : ''}</option>)}</select></label>
      {target && <>
        <label>{t('目标位置')}<input value={query} disabled={busy} onChange={event => setQuery(event.target.value)} placeholder={t('搜索目标页面')} /></label>
        <div className="destination-list move-destinations" role="group" aria-label={t('选择目标位置')}>
          <button type="button" disabled={busy} aria-pressed={selection === null} onClick={() => setSelection(null)}><House size={16} />{t('项目空间根目录')}</button>
          {destinations.filter(({ label }) => !filter || label.toLocaleLowerCase().includes(filter)).map(({ item, label }) =>
            <button type="button" disabled={busy} aria-pressed={selection === item.id} key={item.id} title={label} onClick={() => setSelection(item.id)}>
              <PageGlyph icon={item.icon} /><span>{label}</span>
            </button>)}
        </div>
      </>}
      {!target && !loadError && <p className="quiet-empty" role="status">{t('正在加载目标空间…')}</p>}
      {message && <p className="form-error" role="alert">{t(message)}</p>}
      <div className="modal-actions"><button type="button" className="soft-button" disabled={busy} onClick={dismiss}>{t('取消')}</button>
        <button type="submit" className="primary" disabled={busy || !canMove}>{busy ? t('正在移动…') : t('移动到此处')}</button>
      </div>
    </form>
  </>}</Modal>
}
