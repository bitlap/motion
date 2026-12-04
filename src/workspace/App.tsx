import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ArrowUpFromLine, ArrowUpRight, ChevronRight, CircleCheck, FilePlus2, House, Search, Star, Table2, X } from 'lucide-react'
import { download, exportArchive, importArchive, type ImportResult } from '../data/archive'
import { CloudSyncStatus, CosSettingsPanel } from '../sync/CosPanels'
import { CellEditor, DatabaseView } from '../database/Database'
import { documentFont, DocumentMenu } from '../editor/DocumentMenu'
import { DocumentOutline } from '../editor/DocumentOutline'
import { Editor } from '../editor/Editor'
import { IconPicker } from '../ui/IconPicker'
import { accessiblePages, ancestry, block, createEmptyWorkspace, defaultDatabase, defaultSpaceId, key, newPage, now, revisePage, titleOf, type Cell, type Page, type PageIcon, type ProjectSpace, type SpaceCatalog, type Workspace } from '../data/model'
import { PageMovePanel } from './PageMovePanel'
import { placePage, purgeTrashedPages, type Placement } from './page-tree'
import { applyTheme, loadPreferences, savePreferences, systemTheme, type Preferences } from '../ui/preferences'
import { DeleteSpacePanel, NewSpacePanel, SpaceSwitcher } from './ProjectSpaces'
import { SettingsPanel, type SettingsSection } from './Settings'
import { Sidebar } from './Sidebar'
import { TrashPanel } from './TrashPanel'
import { moveBetweenProjects, openProject, projectSession, type ProjectSession } from './spaces'
import { changeDesktopDirectory, chooseExportPath, deleteEmptySpace, hashAsset, isDesktop, loadDesktopStorage, loadSpaces, saveDesktopTheme, saveSpaceIcon, saveSyncedSpace, saveWorkspace, selectProjectSpace, writeAsset, writeExport, type DesktopStorageSettings } from '../data/storage'
import { Modal, PageGlyph } from '../ui/primitives'
import type { SyncRepository } from '../sync/sync-spaces'
import { useCloudSync, type CloudSync } from '../sync/useCloudSync'
import { activeTab, initialTabs, makeTab, projectHref, projectRoute, tabPage, updateTabs, type OpenPage, type TabAction, type TabVisit } from './tabs'
import { defaultSidebarWidth, SidebarResize, WindowTabs } from './WorkspaceChrome'

type Overlay = { kind: 'search' | 'trash' | 'space-icon' }
  | { kind: 'settings'; section: SettingsSection } | { kind: 'import' | 'new-space'; fromSpaceSettings?: boolean }
  | { kind: 'delete-space'; space: ProjectSpace }
  | { kind: 'cos-config'; fromToolbar?: boolean }
  | { kind: 'new'; parentId: string | null } | { kind: 'move' | 'page-icon'; pageId: string }
type Notice = { id: string; message: string; error?: boolean }

const isMacDesktop = isDesktop && /mac/i.test(navigator.platform)

function coverArtwork() {
  return <div className="cover-art" aria-hidden="true">
    <div className="cover-glow" />
    {Array.from({ length: 12 }, (_, index) => <span key={index} style={{ '--ring': index } as React.CSSProperties} />)}
    <i className="cover-core" />
    <i className="cover-orbit" />
  </div>
}

function SearchPanel({ pages, close, navigate }: { pages: Page[]; close: () => void; navigate: OpenPage }) {
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const searchField = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const selectedResult = useRef<HTMLButtonElement>(null)
  const searched = query.trim().toLocaleLowerCase()
  const index = useMemo(() => pages.map(page => {
    const title = titleOf(page)
    const content = page.blocks.map(item => [item.text, item.extra].join(' ')).concat(
      page.database ? page.database.rows.flatMap(row => Object.values(row.values).map(String)) : []
    ).join(' ').trim()
    return { page, title: title.toLocaleLowerCase(), content, searchable: content.toLocaleLowerCase() }
  }), [pages])
  const matches = index.map(({ page, title, content, searchable }) => {
    const offset = searchable.indexOf(searched)
    return { page, score: title.includes(searched) ? 2 : offset >= 0 ? 1 : 0, excerpt: offset >= 0 ? content.slice(Math.max(0, offset - 18), offset + 72) : content.slice(0, 76) }
  }).filter(item => item.score).sort((a, b) => b.score - a.score || b.page.updatedAt.localeCompare(a.page.updatedAt))
  const results = searched ? matches : matches.slice(0, 18)
  const keyboardSelection = useRef(false)
  useLayoutEffect(() => {
    if (keyboardSelection.current) selectedResult.current?.scrollIntoView({ block: 'nearest' })
    keyboardSelection.current = false
  }, [highlight, searched])
  const choose: OpenPage = (id, gesture) => { navigate(id, gesture); close() }
  return <Modal title="搜索资料库" close={close} wide initialFocus={searchField}>
    <div className="search-field"><Search size={19} /><input ref={searchField} type="search" aria-label="搜索资料库" placeholder="搜标题、正文或数据库内容" value={query}
      onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
      onChange={event => { keyboardSelection.current = true; setQuery(event.target.value); setHighlight(0) }} onKeyDown={event => {
      if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const next = Math.max(0, Math.min(results.length - 1, highlight + (event.key === 'ArrowDown' ? 1 : -1)))
        if (next !== highlight) { keyboardSelection.current = true; setHighlight(next) }
      }
      if (event.key === 'Enter' && results[highlight]) { event.preventDefault(); choose(results[highlight].page.id, event) }
    }} /></div>
    <div className="search-results">
      <div className="search-label" role="status">{searched ? `${results.length} 条结果` : '最近页面'}</div>
      {results.map(({ page, excerpt }, index) => <button key={page.id} ref={index === highlight ? selectedResult : undefined}
        className={index === highlight ? 'highlight' : ''} onPointerMove={() => setHighlight(index)} onClick={event => choose(page.id, event)}>
        <PageGlyph icon={page.icon} /><span><strong>{titleOf(page)}</strong>{excerpt && <small>{excerpt}</small>}</span><ArrowUpRight size={15} />
      </button>)}
      {!results.length && <div className="quiet-empty">没找到匹配的页面</div>}
    </div>
  </Modal>
}

function DocumentTitle({ page, change }: { page: Page; change: (title: string) => void }) {
  return <div className="document-title-frame">
    <span aria-hidden="true" className="document-title title-measure">{page.title || '未命名页面'}</span>
    <textarea aria-label="页面标题" className="document-title" rows={1} value={page.title} placeholder="未命名页面" spellCheck={false}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) event.preventDefault()
      }}
      onChange={event => change(event.target.value.replace(/[\r\n]+/g, ' '))} />
  </div>
}

function CreatePanel({ parent, close, create }: { parent?: Page; close: () => void; create: (title: string, database: boolean) => void }) {
  const [title, setTitle] = useState('')
  const [database, setDatabase] = useState(false)
  const name = useRef<HTMLInputElement>(null)
  return <Modal title={parent ? '新建子页面' : '新建页面'} close={close} initialFocus={name}>
    <form className="form-stack" onSubmit={(event: FormEvent) => { event.preventDefault(); create(title.trim(), database) }}>
      <label>页面名称<input ref={name} value={title} onChange={event => setTitle(event.target.value)} placeholder="未命名页面" /></label>
      <div className="template-choices">
        <button type="button" aria-pressed={!database} onClick={() => setDatabase(false)}><FilePlus2 size={18} />文档</button>
        <button type="button" aria-pressed={database} onClick={() => setDatabase(true)}><Table2 size={18} />数据库</button>
      </div>
      <div className="modal-actions"><button type="button" className="soft-button" onClick={close}>取消</button><button className="primary" type="submit">创建页面</button></div>
    </form>
  </Modal>
}

function ImportPanel({ close, apply }: { close: () => void; apply: (result: ImportResult) => Promise<number> }) {
  const [result, setResult] = useState<ImportResult>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [added, setAdded] = useState<number>()
  const input = useRef<HTMLInputElement>(null)
  async function parse(file: File) {
    setBusy(true)
    setError('')
    setResult(undefined)
    setAdded(undefined)
    try { setResult(await importArchive(file)) }
    catch (failure) { setError(failure instanceof Error ? failure.message : '无法读取导入文件') }
    finally { setBusy(false) }
  }
  return <Modal title="导入资料" close={close}>
    <p className="modal-description">Notion Markdown &amp; CSV 导出包或 Motion 备份</p>
    <input ref={input} type="file" className="visually-hidden" accept=".zip,.md,.csv" aria-label="选择导入文件" disabled={busy}
      onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void parse(file) }} />
    <button className="drop-zone" disabled={busy} onClick={() => input.current?.click()}
      onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!busy && event.dataTransfer.files[0]) void parse(event.dataTransfer.files[0]) }}>
      <ArrowUpFromLine size={24} /><strong>{busy ? '处理中…' : '点击选择或拖入文件'}</strong><span>ZIP、MD、CSV</span>
    </button>
    {error && <p className="form-error" role="alert">{error}</p>}
    {result && <div className="import-summary">
      <strong>{result.snapshot ? 'Motion 备份' : '读取完成'} · {result.pages.length} 个页面，{Object.keys(result.assets).length} 个附件</strong>
      {result.snapshot && added === undefined && <p>恢复备份会替换当前资料库。</p>}
      {added !== undefined && <p>{result.snapshot ? '备份已恢复。' : `已新增 ${added} 个页面。已有页面保留当前内容。`}</p>}
      {result.warnings.length > 0 && <details><summary>{result.warnings.length} 项需要检查</summary>
        <ul>{result.warnings.slice(0, 30).map(warning => <li key={warning}>{warning}</li>)}</ul>
      </details>}
    </div>}
    <div className="modal-actions">
      <button className="soft-button" onClick={close}>{added === undefined ? '取消' : '完成'}</button>
      {result && added === undefined && <button disabled={busy} className="primary" onClick={async () => {
        setBusy(true)
        setError('')
        try { setAdded(await apply(result)) }
        catch (failure) { setError(failure instanceof Error ? failure.message : '无法应用导入') }
        finally { setBusy(false) }
      }}>{result.snapshot ? '替换并恢复' : '导入资料库'}</button>}
    </div>
  </Modal>
}

type OpenProject = { catalog: SpaceCatalog; session: ProjectSession; entry?: TabAction }

function WorkspaceView({ catalog, session, entry, switching, selectSpace, createSpace, deleteSpace, changeSpaceIcon, cloud,
  loadSpace, moveToSpace, followPage, display, persistDisplay, storage, moveStorage }: OpenProject & {
  switching: boolean; selectSpace: (id: string) => Promise<void>; createSpace: (name: string) => Promise<void>
  deleteSpace: (id: string) => Promise<void>
  changeSpaceIcon: (icon?: PageIcon) => Promise<void>
  cloud: CloudSync
  loadSpace: (id: string) => Promise<Workspace>
  moveToSpace: (id: string, parentId: string | null, targetSpaceId: string) => Promise<void>
  followPage: (id: string, newTab: boolean, foreground: boolean) => Promise<string | undefined>
  display: Preferences; persistDisplay: (value: Preferences) => Promise<void>
  storage?: DesktopStorageSettings; moveStorage: (directory: string) => Promise<void>
}) {
  const spaceId = catalog.activeId
  const space = catalog.spaces.find(item => item.id === spaceId)!
  const { workspace, saveStatus } = useSyncExternalStore(session.subscribe, session.snapshot)
  const { commit } = session
  const [tabState, dispatchTab] = useReducer(updateTabs, entry, action => {
    const previous = session.tabs ?? initialTabs(null)
    if (!session.tabs && action?.type === 'follow') return initialTabs(action.pageId)
    return { ...(action ? updateTabs(previous, action) : previous), pushUrl: false }
  })
  const selectedTab = activeTab(tabState)
  const active = tabPage(selectedTab)
  const [overlay, setOverlay] = useState<Overlay>()
  const [notice, setNotice] = useState<Notice>()
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [sidebarWidth, setSidebarWidth] = useState(defaultSidebarWidth)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [favoritePulse, setFavoritePulse] = useState<string>()
  const [pageMenu, setPageMenu] = useState(false)
  const [exporting, setExporting] = useState(false)
  const layout = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const scrollPositions = useRef(new Map<string, Map<string | null, number>>())

  const inform = (message: string, error = false) => setNotice({ id: key(), message, error })
  const close = () => setOverlay(undefined)
  const openSpaceSettings = () => setOverlay({ kind: 'settings', section: 'space' })
  async function changeDisplay(next: Preferences) {
    try {
      await persistDisplay(next)
    } catch {
      inform('无法保存显示设置，请重试', true)
    }
  }
  function pageTransition() {
    setPageMenu(false)
    setMobileOpen(false)
  }
  const navigate: OpenPage = (id, gesture) => {
    const latest = session.snapshot().workspace
    const newTab = !!(gesture?.metaKey || (gesture?.ctrlKey && !/mac/i.test(navigator.platform)))
    const foreground = !newTab || !!gesture?.shiftKey
    if (!accessiblePages(latest.pages).some(page => page.id === id)) {
      void followPage(id, newTab, foreground).then(spaceName => {
        if (!spaceName) inform('页面不存在或已移入回收站', true)
        else if (!foreground) inform(`已在「${spaceName}」打开新标签`)
      }, () => inform('无法打开页面', true))
      pageTransition()
      return
    }
    if (newTab) {
      dispatchTab({ type: 'open', tab: makeTab(id), foreground })
    } else if (id !== (active ?? latest.homeId)) {
      dispatchTab({ type: 'navigate', id })
    }
    pageTransition()
  }

  useEffect(() => {
    const routeChange = () => {
      const route = projectRoute()
      if ((route?.spaceId ?? defaultSpaceId) !== spaceId) return
      dispatchTab({ type: 'follow', pageId: route?.pageId ?? null, visit: window.history.state?.motionVisit })
      pageTransition()
    }
    const shortcut = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return
      if ((event.metaKey || event.ctrlKey) && event.code === 'Comma') {
        event.preventDefault()
        setOverlay(previous => previous?.kind === 'settings' ? undefined : { kind: 'settings', section: 'global' })
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOverlay(previous => previous?.kind === 'search' ? undefined : { kind: 'search' })
      }
      if ((event.metaKey || event.ctrlKey) && event.code === 'Backslash') {
        event.preventDefault()
        if (window.matchMedia('(max-width: 640px)').matches) setMobileOpen(previous => !previous)
        else setSidebarOpen(previous => !previous)
      }
      if (event.key === 'Escape') {
        setPageMenu(false)
        setMobileOpen(false)
      }
    }
    window.addEventListener('hashchange', routeChange)
    window.addEventListener('popstate', routeChange)
    window.addEventListener('keydown', shortcut)
    return () => {
      window.removeEventListener('hashchange', routeChange)
      window.removeEventListener('popstate', routeChange)
      window.removeEventListener('keydown', shortcut)
    }
  }, [spaceId])

  useLayoutEffect(() => {
    const media = systemTheme()
    applyTheme(display.theme, media.matches)
    if (display.theme !== 'system') return
    const follow = (event: MediaQueryListEvent) => applyTheme('system', event.matches)
    media.addEventListener('change', follow)
    return () => media.removeEventListener('change', follow)
  }, [display.theme])

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(undefined), 4500)
    return () => window.clearTimeout(timeout)
  }, [notice])

  useLayoutEffect(() => {
    session.tabs = tabState
    const previous: TabVisit | undefined = window.history.state?.motionVisit
    const route = projectRoute()
    const samePage = (route?.spaceId ?? defaultSpaceId) === spaceId && (route?.pageId ?? null) === active
    if (samePage && previous?.tabId === selectedTab.id && previous.cursor === selectedTab.cursor) return
    const visit: TabVisit = { tabId: selectedTab.id, cursor: selectedTab.cursor, pageId: active }
    const url = projectHref(spaceId, active)
    const history = window.history
    if (!isDesktop && tabState.pushUrl && !samePage) history.pushState({ motionVisit: visit }, '', url)
    else history.replaceState({ motionVisit: visit }, '', url)
  }, [active, selectedTab.id, selectedTab.cursor, session, spaceId, tabState])

  useLayoutEffect(() => {
    scroll.current?.scrollTo(0, scrollPositions.current.get(selectedTab.id)?.get(active) ?? 0)
  }, [active, selectedTab.id])

  const available = accessiblePages(workspace.pages)
  const pageById = new Map(available.map(item => [item.id, item]))
  const home = pageById.get(workspace.homeId) ?? available[0]
  const page = active === null ? home : pageById.get(active)
  const chain = page ? ancestry(page.id, available) : []
  const parent = page?.parentId ? available.find(item => item.id === page.parentId) : undefined
  const blocks = page?.blocks
  const headings = useMemo(() => blocks?.filter(item => /^h[123]$/.test(item.kind)) ?? [], [blocks])
  const children = available.filter(item => item.parentId === page?.id && !item.row)
  const backlinks = available.filter(item => item.id !== page?.id && item.blocks.some(entry => entry.target === page?.id || (page && entry.text.includes(`motion-page:${page.id}`))))
  const row = page?.row ? parent?.database?.rows.find(item => item.pageId === page.id) : undefined
  const showOutline = !!page && !page.database && (page.showOutline ?? (headings.length > 0 || backlinks.length > 0))
  const fullWidth = !!(page?.database || page?.fullWidth)
  const editingPageId = page?.id
  const blockHistory = useMemo(() => session.editHistory.get(editingPageId ?? '') ?? { past: [], future: [] }, [editingPageId, session])

  function patchPage(id: string, change: (previous: Page) => Page) {
    return commit(latest => ({ ...latest, pages: latest.pages.map(item => item.id === id ? revisePage(item, change(item)) : item) }))
  }

  function setPageAppearance(id: string, appearance: Pick<Page, 'font' | 'fullWidth' | 'showOutline'>) {
    void commit(latest => ({ ...latest, pages: latest.pages.map(item => item.id === id ? { ...item, ...appearance } : item) }))
      .catch(() => inform('无法保存页面显示设置，请重试', true))
  }

  function trashPage(id: string) {
    const current = session.snapshot().workspace
    if (id === current.homeId || !current.pages.some(item => item.id === id && !item.deleted)) return
    const viewing = active && ancestry(active, current.pages).some(item => item.id === id)
    void patchPage(id, item => ({ ...item, deleted: true })).then(() => inform('已移入回收站'), () => inform('无法保存，请重试', true))
    if (viewing) navigate(current.pages.find(item => item.id === id)?.parentId ?? current.homeId)
    setPageMenu(false)
  }

  async function purgeTrash(ids: string[]) {
    await cloud.changeLocalSpaces(async () => {
      const reservation = session.reserve()
      try {
        await session.flush()
        const previous = session.snapshot().workspace
        const next = purgeTrashedPages(previous, ids)
        if (next === previous) return
        await saveWorkspace(spaceId, next, previous)
        reservation.install(next)
        const remaining = new Set(next.pages.map(page => page.id))
        for (const id of session.editHistory.keys()) if (!remaining.has(id)) session.editHistory.delete(id)
      } finally { reservation.release() }
    })
  }

  function placeTreePage(id: string, target: Placement) {
    try { void commit(latest => placePage(latest, id, target)).catch(() => inform('无法保存目录顺序，请重试', true)) }
    catch (failure) { inform(failure instanceof Error ? failure.message : '无法移动页面', true) }
  }

  function create(parentId: string | null, title: string, database: boolean) {
    const next = newPage(parentId, title, database ? 'database' : 'file')
    if (database) { next.database = defaultDatabase(); next.blocks = [] }
    void commit(latest => ({ ...latest, pages: [...latest.pages, next] }))
    close()
    navigate(next.id)
  }

  function addRecord(id: string, values: Record<string, Cell> = {}) {
    const record = { ...newPage(id), row: true }
    void commit(latest => ({
      ...latest,
      pages: [...latest.pages.map(item => item.id === id && item.database
        ? revisePage(item, { ...item, database: { ...item.database, rows: [...item.database.rows, { pageId: record.id, values }] } })
        : item), record],
    }))
    navigate(record.id)
  }

  function updateRecord(parentId: string, pageId: string, fieldId: string, value: Cell) {
    return commit(latest => ({ ...latest, pages: latest.pages.map(item => {
      if (item.id === pageId) return revisePage(item, item)
      if (item.id !== parentId || !item.database) return item
      const rows = item.database.rows.map(row => row.pageId === pageId
        ? { ...row, values: { ...row.values, [fieldId]: value } } : row)
      return revisePage(item, { ...item, database: { ...item.database, rows } })
    }) }))
  }

  async function addAttachment(file: File) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const id = await hashAsset(bytes)
    await writeAsset(id, bytes)
    await commit(latest => ({ ...latest, assets: { ...latest.assets, [id]: latest.assets[id] ?? { name: file.name, type: file.type, size: file.size } } }))
    return id
  }

  async function applyImport(result: ImportResult) {
    if (result.snapshot) {
      await commit(() => result.snapshot!)
      navigate(result.snapshot.homeId)
      return result.snapshot.pages.length
    }
    const ids = new Set(session.snapshot().workspace.pages.map(item => item.id))
    const fresh = result.pages.filter(item => !ids.has(item.id))
    await commit(latest => ({ ...latest, pages: [...latest.pages, ...fresh], assets: { ...result.assets, ...latest.assets } }))
    if (fresh[0]) navigate(fresh[0].id)
    return fresh.length
  }

  async function makeBackup() {
    setExporting(true)
    try {
      const filename = `Motion-${new Date().toISOString().slice(0, 10)}.zip`
      const path = isDesktop ? await chooseExportPath(filename) : undefined
      if (path === null) return
      const archive = await exportArchive(session.snapshot().workspace)
      if (path) await writeExport(path, archive)
      else download(archive, filename)
      inform('已导出资料库')
    } catch (error) { inform(error instanceof Error ? error.message : '导出失败', true) }
    finally { setExporting(false) }
  }

  function duplicate(item: Page) {
    const original = session.snapshot().workspace
    const subtree = original.pages.filter(candidate => ancestry(candidate.id, original.pages).some(ancestor => ancestor.id === item.id) && !candidate.deleted)
    const map = new Map(subtree.map(candidate => [candidate.id, key()]))
    const duplicates = subtree.map(candidate => ({
      ...candidate, id: map.get(candidate.id)!, parentId: candidate.parentId ? map.get(candidate.parentId) ?? candidate.parentId : null,
      title: candidate.id === item.id ? `${titleOf(candidate)} 副本` : candidate.title,
      blocks: candidate.blocks.map(entry => ({ ...entry, id: key(),
        text: entry.text.replace(/motion-page:([\w-]+)/g, (_, id: string) => `motion-page:${map.get(id) ?? id}`),
        target: entry.target ? map.get(entry.target) ?? entry.target : undefined,
      })), favorite: false, updatedAt: now(), revision: 1,
      database: candidate.database ? { ...candidate.database, rows: candidate.database.rows.flatMap(record => map.has(record.pageId) ? [{ ...record, pageId: map.get(record.pageId)! }] : []) } : undefined,
    }))
    void commit(latest => ({
      ...latest,
      pages: [...latest.pages.map(candidate => {
        if (!item.row || item.parentId !== candidate.id || !candidate.database) return candidate
        const record = candidate.database.rows.find(entry => entry.pageId === item.id)
        return record ? revisePage(candidate, { ...candidate, database: { ...candidate.database, rows: [...candidate.database.rows, { ...record, pageId: map.get(item.id)! }] } }) : candidate
      }), ...duplicates],
    })).then(() => inform('已创建副本'), () => inform('无法保存副本，请重试', true))
    navigate(map.get(item.id)!)
  }

  return <div ref={layout} className={`workspace ${sidebarOpen ? '' : 'sidebar-collapsed'}`}
    style={{ '--sidebar-width': `${sidebarWidth}px` } as CSSProperties}>
    <WindowTabs native={isMacDesktop} tabs={tabState.tabs} current={selectedTab.id} pages={pageById} home={home}
      sidebarOpen={sidebarOpen} mobileOpen={mobileOpen} toggleSidebar={() => setSidebarOpen(previous => !previous)}
      toggleMobile={() => setMobileOpen(previous => !previous)} canGoBack={selectedTab.cursor > 0}
      canGoForward={selectedTab.cursor < selectedTab.visits.length - 1}
      step={offset => { dispatchTab({ type: 'step', offset }); pageTransition() }}
      activate={id => { dispatchTab({ type: 'select', id }); pageTransition() }}
      close={id => { scrollPositions.current.delete(id); dispatchTab({ type: 'close', id }); pageTransition() }}
      add={() => { dispatchTab({ type: 'open', tab: makeTab(home?.id ?? null), foreground: true }); pageTransition() }} />
    <Sidebar switcher={<SpaceSwitcher catalog={catalog} busy={switching} select={id => void selectSpace(id).catch(() => inform('无法切换项目空间，请重试', true))}
      create={() => setOverlay({ kind: 'new-space' })} remove={space => setOverlay({ kind: 'delete-space', space })} settings={openSpaceSettings} />}
      pages={available} homeId={workspace.homeId} current={page?.id ?? ''} navigate={navigate} mobileOpen={mobileOpen} closeMobile={() => setMobileOpen(false)}
      search={() => setOverlay({ kind: 'search' })} create={parentId => setOverlay({ kind: 'new', parentId })}
      move={pageId => setOverlay({ kind: 'move', pageId })} trash={trashPage} duplicate={duplicate} place={placeTreePage}
      importArchive={() => setOverlay({ kind: 'import' })} showTrash={() => setOverlay({ kind: 'trash' })}
      showSettings={() => setOverlay({ kind: 'settings', section: 'global' })} />
    <SidebarResize workspace={layout} expanded={sidebarOpen} width={sidebarWidth}
      toggle={() => setSidebarOpen(previous => !previous)}
      change={width => { setSidebarOpen(width !== null); if (width !== null) setSidebarWidth(width) }} />
    <main className="workspace-main">
      <header className="topbar">
        <div className="breadcrumb" aria-label="当前位置">
          <button className="icon-button" title="工作台" onClick={event => navigate(workspace.homeId, event)}><House size={16} /></button>
          {chain.map((item, index) => <span key={item.id}><ChevronRight size={13} />{index === chain.length - 1
            ? <strong>{titleOf(item)}</strong>
            : <button onClick={event => navigate(item.id, event)}>{titleOf(item)}</button>}</span>)}
        </div>
        <div className="top-actions">
          <button className={`saved-status ${saveStatus}`} title={saveStatus === 'error' ? '重试保存' : '所有修改保存在本设备'} onClick={() => {
            if (saveStatus === 'error') void commit(latest => latest)
          }}><span /><span>{saveStatus === 'saved' ? '已保存' : saveStatus === 'pending' ? '保存中' : '保存失败，点击重试'}</span></button>
          {isDesktop && <CloudSyncStatus cloud={cloud} open={() => {
            setPageMenu(false)
            setOverlay(cloud.config ? { kind: 'settings', section: 'global' } : { kind: 'cos-config', fromToolbar: true })
          }} />}
          {page && <button className={`icon-button favorite-toggle ${page.favorite ? 'marked' : ''} ${favoritePulse === page.id ? 'favorite-pulse' : ''}`}
            title={page.favorite ? '取消收藏' : '收藏页面'} aria-pressed={page.favorite}
            onAnimationEnd={() => setFavoritePulse(undefined)}
            onClick={event => {
              setFavoritePulse(!page.favorite && event.detail > 0 && !matchMedia('(prefers-reduced-motion: reduce)').matches ? page.id : undefined)
              patchPage(page.id, currentPage => ({ ...currentPage, favorite: !currentPage.favorite }))
            }}><Star size={18} /></button>}
          {page && <DocumentMenu page={page} open={pageMenu} setOpen={setPageMenu} outline={showOutline}
            setAppearance={value => setPageAppearance(page.id, value)}
            toggleCover={() => { void patchPage(page.id, value => ({ ...value, cover: !value.cover })).catch(() => inform('无法保存封面，请重试', true)) }}
            addChild={() => setOverlay({ kind: 'new', parentId: page.id })} duplicate={() => duplicate(page)}
            move={!page.row && page.id !== workspace.homeId ? () => setOverlay({ kind: 'move', pageId: page.id }) : undefined}
            trash={page.id !== workspace.homeId ? () => trashPage(page.id) : undefined} />}
        </div>
      </header>
      {showOutline && page && <DocumentOutline key={`${selectedTab.id}:${page.id}`} headings={headings} backlinks={backlinks} scroll={scroll} navigate={navigate} />}
      <div className="workspace-body" id="active-page" role="tabpanel" aria-labelledby={`tab-${selectedTab.id}`} ref={scroll}
        onScroll={event => {
          const positions = scrollPositions.current.get(selectedTab.id) ?? new Map<string | null, number>()
          positions.set(active, event.currentTarget.scrollTop)
          scrollPositions.current.set(selectedTab.id, positions)
        }}>
        {page ? <div className={`work-area ${fullWidth ? 'wide-doc' : ''}`}>
          <article className="document" data-page-font={documentFont(page.font)} key={`${selectedTab.id}:${page.id}`}>
            <header className={`document-header ${page.cover ? 'covered' : ''}`}>
              {page.cover && coverArtwork()}
              <div className="document-heading">
                <button type="button" className={`document-icon ${page.cover ? 'cover-icon' : ''}`} title="更改页面图标"
                  onClick={() => setOverlay({ kind: 'page-icon', pageId: page.id })}><PageGlyph icon={page.icon} size={26} /></button>
                <DocumentTitle page={page} change={title => { void patchPage(page.id, value => ({ ...value, title })) }} />
              </div>
            </header>
            {row && parent?.database && <div className="record-properties" aria-label="记录属性">
              {parent.database.fields.map(field => <label key={field.id}><span>{field.name}</span><CellEditor field={field} value={row.values[field.id]}
                change={value => updateRecord(parent.id, page.id, field.id, value)} /></label>)}
            </div>}
            {page.database ? <DatabaseView database={page.database} pages={available} update={database => patchPage(page.id, value => ({ ...value, database }))} open={navigate} add={values => addRecord(page.id, values)} />
              : <Editor page={page} pages={available} assets={workspace.assets} history={blockHistory} update={blocks => {
                session.editHistory.set(page.id, blockHistory)
                void patchPage(page.id, value => ({ ...value, blocks }))
              }}
                openPage={navigate} addAttachment={addAttachment}
                report={message => inform(message, true)} />}
            {children.length > 0 && <section className="child-pages"><h2>子页面</h2>{children.map(child =>
              <button key={child.id} onClick={event => navigate(child.id, event)}><PageGlyph icon={child.icon} /><span>{titleOf(child)}</span><ChevronRight size={14} /></button>
            )}</section>}
          </article>
        </div> : active ? <div className="unavailable-page">
          <h2>当前空间中没有此页面</h2>
          <p>页面可能已移到其他项目空间，或已移入回收站。</p>
          <div>
            <button className="soft-button" onClick={() => navigate(active)}>在其他空间查找</button>
            <button className="soft-button" onClick={() => setOverlay({ kind: 'trash' })}>打开回收站</button>
          </div>
        </div> : <div className="startup"><button className="primary" onClick={() => setOverlay({ kind: 'new', parentId: null })}>新建页面</button></div>}
      </div>
    </main>
    {overlay?.kind === 'search' && <SearchPanel pages={available} close={close} navigate={navigate} />}
    {overlay?.kind === 'new' && <CreatePanel parent={available.find(item => item.id === overlay.parentId)} close={close} create={(title, database) => create(overlay.parentId, title, database)} />}
    {overlay?.kind === 'new-space' && <NewSpacePanel close={overlay.fromSpaceSettings ? openSpaceSettings : close} create={createSpace} busy={switching} />}
    {overlay?.kind === 'delete-space' && <DeleteSpacePanel space={overlay.space} close={close} busy={switching}
      remove={() => deleteSpace(overlay.space.id)} />}
    {overlay?.kind === 'page-icon' && <IconPicker title="更改页面图标" close={close} selected={pageById.get(overlay.pageId)?.icon}
      choose={icon => patchPage(overlay.pageId, value => ({ ...value, icon }))} />}
    {overlay?.kind === 'space-icon' && <IconPicker title="更改空间图标" close={openSpaceSettings}
      selected={space.icon} choose={changeSpaceIcon} reset={space.icon ? () => changeSpaceIcon() : undefined} />}
    {overlay?.kind === 'import' && <ImportPanel close={overlay.fromSpaceSettings ? openSpaceSettings : close} apply={applyImport} />}
    {overlay?.kind === 'cos-config' && <CosSettingsPanel config={cloud.config} loadError={cloud.configError}
      close={overlay.fromToolbar ? close : () => setOverlay({ kind: 'settings', section: 'global' })}
      save={cloud.save} disconnect={cloud.disconnect} />}
    {overlay?.kind === 'trash' && <TrashPanel pages={workspace.pages.filter(item => item.deleted && item.id !== workspace.homeId)}
      close={close} purge={purgeTrash} restore={async id => {
        await commit(latest => {
          const chain = new Set(ancestry(id, latest.pages).map(ancestor => ancestor.id))
          return { ...latest, pages: latest.pages.map(entry => chain.has(entry.id) && entry.deleted ? revisePage(entry, { ...entry, deleted: false }) : entry) }
        })
        inform('已恢复页面')
      }} />}
    {overlay?.kind === 'move' && (() => {
      const item = available.find(candidate => candidate.id === overlay.pageId)
      if (!item) return null
      return <PageMovePanel page={item} spaces={catalog.spaces} current={spaceId} workspace={workspace} load={loadSpace} close={close}
        move={async (target, parentId) => {
          if (target === spaceId) {
            await commit(latest => placePage(latest, item.id, { parentId }))
            inform('已移动页面')
            return
          }
          const viewing = active && ancestry(active, workspace.pages).some(candidate => candidate.id === item.id)
          await moveToSpace(item.id, parentId, target)
          if (viewing) navigate(item.parentId ?? workspace.homeId)
          inform(`已移动到「${catalog.spaces.find(candidate => candidate.id === target)?.name ?? '目标空间'}」`)
        }} />
    })()}
    {overlay?.kind === 'settings' && <SettingsPanel section={overlay.section} select={section => setOverlay({ kind: 'settings', section })}
      space={space} display={display} changeDisplay={changeDisplay} close={close} changeIcon={() => setOverlay({ kind: 'space-icon' })}
      createSpace={() => setOverlay({ kind: 'new-space', fromSpaceSettings: true })}
      importArchive={() => setOverlay({ kind: 'import', fromSpaceSettings: true })} exportArchive={() => void makeBackup()} exporting={exporting}
      cloud={cloud} configureCos={() => setOverlay({ kind: 'cos-config' })} storage={storage} moveStorage={moveStorage} />}
    {notice && <div className={`toast ${notice.error ? 'toast-error' : ''}`} role="status">
      {!notice.error && <CircleCheck size={17} />}<span>{notice.message}</span><button className="icon-button" title="关闭通知" onClick={() => setNotice(undefined)}><X size={15} /></button>
    </div>}
  </div>
}

function App() {
  const [opened, setOpened] = useState<OpenProject>()
  const [loadError, setLoadError] = useState('')
  const [switching, setSwitching] = useState(false)
  const [closeError, setCloseError] = useState(false)
  const [display, setDisplay] = useState(loadPreferences)
  const [storage, setStorage] = useState<DesktopStorageSettings>()
  const sessions = useRef(new Map<string, ProjectSession>())
  const loadingSessions = useRef(new Map<string, Promise<ProjectSession>>())
  const changing = useRef(false)
  const relocation = useRef<Promise<void>>(undefined)
  const activeSpace = useRef<string>(undefined)
  const localVersion = useRef(0)
  const [, renderLocalVersion] = useReducer((version: number) => version + 1, 0)
  const markLocalChange = useCallback(() => {
    localVersion.current++
    renderLocalVersion()
  }, [])
  useLayoutEffect(() => { activeSpace.current = opened?.catalog.activeId }, [opened?.catalog.activeId])

  useEffect(() => {
    const hasUnsavedChanges = () => [...sessions.current.values()].some(session => session.snapshot().saveStatus !== 'saved')
    if (!isDesktop) {
      const unload = (event: BeforeUnloadEvent) => {
        if (!hasUnsavedChanges()) return
        event.preventDefault()
        event.returnValue = ''
      }
      const flushHidden = () => {
        if (document.visibilityState === 'hidden') {
          for (const session of sessions.current.values()) void session.flush().catch(() => undefined)
        }
      }
      window.addEventListener('beforeunload', unload)
      document.addEventListener('visibilitychange', flushHidden)
      return () => {
        window.removeEventListener('beforeunload', unload)
        document.removeEventListener('visibilitychange', flushHidden)
      }
    }
    let closing = false
    const unlisten = getCurrentWindow().onCloseRequested(async event => {
      if (closing) { event.preventDefault(); return }
      closing = true
      try {
        await relocation.current?.catch(() => undefined)
        await Promise.all([...sessions.current.values()].map(session => session.settle()))
      } catch {
        event.preventDefault()
        setCloseError(true)
        closing = false
      }
    })
    void unlisten.catch(() => undefined)
    return () => { void unlisten.then(release => release(), () => undefined) }
  }, [])

  const getSession = useCallback(async (id: string) => {
    const existing = sessions.current.get(id)
    if (existing) return existing
    const pending = loadingSessions.current.get(id)
    if (pending) return pending
    const opening = openProject(id, markLocalChange).then(session => {
      sessions.current.set(id, session)
      return session
    }).finally(() => loadingSessions.current.delete(id))
    loadingSessions.current.set(id, opening)
    return opening
  }, [markLocalChange])

  const loadSpace = useCallback(async (id: string) => (await getSession(id)).snapshot().workspace, [getSession])

  const repository = useMemo<SyncRepository>(() => ({
    catalog: loadSpaces,
    async load(id) {
      const session = await getSession(id)
      await session.flush()
      return session.snapshot().workspace
    },
    async apply(space, workspace, expected) {
      if (expected) {
        const session = await getSession(space.id)
        await session.commit(latest => {
          if (latest !== expected.workspace) throw new Error('本机页面在同步期间发生了变化，请重试')
          return workspace
        }, true)
      } else {
        if ((await loadSpaces()).spaces.some(item => item.id === space.id)) throw new Error('该空间已在本机创建，请重试')
        await saveWorkspace(space.id, workspace)
      }
      const catalog = await saveSyncedSpace(space, expected?.space)
      setOpened(current => current && { ...current, catalog: { ...current.catalog, spaces: catalog.spaces } })
    },
  }), [getSession])
  const cloud = useCloudSync(repository, !!opened, localVersion)

  useEffect(() => {
    let live = true
    async function start() {
      if (isDesktop) {
        const settings = await loadDesktopStorage(loadPreferences().theme)
        if (!live) return
        setStorage(settings)
        setDisplay({ theme: settings.theme })
        applyTheme(settings.theme)
      }
      const catalog = await loadSpaces()
      if (!live) return
      const route = projectRoute()
      const activeId = route && catalog.spaces.some(space => space.id === route.spaceId) ? route.spaceId : catalog.activeId
      const session = await getSession(activeId)
      if (!live) return
      const next = activeId === catalog.activeId ? catalog : await selectProjectSpace(activeId)
      if (!live) return
      sessions.current.set(activeId, session)
      setOpened({ catalog: next, session, entry: route?.spaceId === activeId ? { type: 'follow', pageId: route.pageId } : undefined })
    }
    void start().catch(error => { if (live) setLoadError(error instanceof Error ? error.message : String(error)) })
    return () => { live = false }
  }, [getSession])

  const activate = useCallback(async (space: ProjectSpace, create = false, entry?: TabAction) => {
    if (!opened || changing.current || space.id === opened.catalog.activeId) return false
    changing.current = true
    setSwitching(true)
    try {
      await opened.session.flush()
      let session = sessions.current.get(space.id)
      if (create) {
        const workspace = createEmptyWorkspace()
        await saveWorkspace(space.id, workspace)
        session = projectSession(space.id, workspace, markLocalChange)
      }
      session ??= await getSession(space.id)
      const catalog = await selectProjectSpace(space.id, create ? space : undefined)
      if (create) markLocalChange()
      sessions.current.set(space.id, session)
      setOpened({ catalog, session, entry })
      return true
    } finally {
      changing.current = false
      setSwitching(false)
    }
  }, [getSession, markLocalChange, opened])

  useEffect(() => {
    if (!opened) return
    const follow = () => {
      const route = projectRoute()
      const space = opened.catalog.spaces.find(candidate => candidate.id === (route?.spaceId ?? defaultSpaceId))
      if (!space || space.id === opened.catalog.activeId || changing.current) return
      void activate(space, false, { type: 'follow', pageId: route?.pageId ?? null, visit: window.history.state?.motionVisit }).catch(() => {
        const current = opened.session.tabs
        const pageId = current ? tabPage(activeTab(current)) : null
        window.history.replaceState({}, '', projectHref(opened.catalog.activeId, pageId))
      })
    }
    window.addEventListener('hashchange', follow)
    window.addEventListener('popstate', follow)
    return () => {
      window.removeEventListener('hashchange', follow)
      window.removeEventListener('popstate', follow)
    }
  }, [activate, opened])

  if (!opened) return <div className="startup">
    <img src={`${import.meta.env.BASE_URL}motion.svg`} alt="" />
    <strong>{loadError ? '无法打开资料库' : '正在打开资料库…'}</strong>
    {loadError && <><p>{loadError}</p><button className="soft-button" onClick={() => window.location.reload()}>重试</button></>}
  </div>

  return <><WorkspaceView key={opened.catalog.activeId} {...opened} switching={switching} cloud={cloud}
    loadSpace={loadSpace} display={display} storage={storage}
    persistDisplay={async value => {
      if (isDesktop) {
        await saveDesktopTheme(value.theme)
        try { savePreferences(value) } catch { /* Only the startup theme cache lives in WebView storage. */ }
      } else savePreferences(value)
      setDisplay(value)
    }}
    moveStorage={async directory => {
      if (changing.current) throw new Error('正在更新项目空间，请稍后重试')
      changing.current = true
      const operation = cloud.changeLocalSpaces(async () => {
        await Promise.all(loadingSessions.current.values())
        await Promise.all([...sessions.current.values()].map(session => session.settle()))
        setStorage(await changeDesktopDirectory(directory))
      })
      relocation.current = operation
      try { await operation }
      finally { changing.current = false; relocation.current = undefined }
    }}
    moveToSpace={async (pageId, parentId, targetSpaceId) => {
      if (changing.current || !opened.catalog.spaces.some(space => space.id === targetSpaceId && space.id !== opened.catalog.activeId)) {
        throw new Error('目标空间不可用，请重试')
      }
      changing.current = true
      try {
        await cloud.changeLocalSpaces(async () => {
          const target = await getSession(targetSpaceId)
          await moveBetweenProjects(opened.session, target, pageId, parentId)
        })
      } finally { changing.current = false }
    }}
    followPage={async (id, newTab, foreground) => {
      for (const space of opened.catalog.spaces) {
        if (space.id === opened.catalog.activeId) continue
        const target = await getSession(space.id).catch(() => undefined)
        if (!target || !accessiblePages(target.snapshot().workspace.pages).some(page => page.id === id)) continue
        if (changing.current || activeSpace.current !== opened.catalog.activeId) throw new Error('正在切换项目空间')
        if (!foreground) {
          target.tabs = updateTabs(target.tabs ?? initialTabs(null), { type: 'open', tab: makeTab(id), foreground: false })
        } else {
          const entry: TabAction = newTab ? { type: 'open', tab: makeTab(id), foreground: true } : { type: 'follow', pageId: id }
          if (!await activate(space, false, entry)) throw new Error('正在切换项目空间')
        }
        return space.name
      }
    }}
    selectSpace={async id => {
      const space = opened.catalog.spaces.find(candidate => candidate.id === id)
      if (space) await activate(space)
    }}
    createSpace={async name => { await activate({ id: key(), name }, true) }}
    deleteSpace={async id => {
      if (id === defaultSpaceId) throw new Error('默认空间无法删除')
      if (changing.current) throw new Error('正在更新项目空间，请稍后重试')
      changing.current = true
      setSwitching(true)
      try {
        await cloud.changeLocalSpaces(async () => {
          const fallback = await getSession(defaultSpaceId)
          const target = await getSession(id)
          const reservation = target.reserve()
          try {
            await target.flush()
            const catalog = await deleteEmptySpace(id)
            reservation.remove()
            sessions.current.delete(id)
            const session = catalog.spaces.some(space => space.id === opened.session.spaceId) ? opened.session : fallback
            setOpened({ catalog: { ...catalog, activeId: session.spaceId }, session })
            markLocalChange()
          } finally { reservation.release() }
        })
      } finally { changing.current = false; setSwitching(false) }
    }}
    changeSpaceIcon={async icon => {
      const { spaces } = await saveSpaceIcon(opened.catalog.activeId, icon)
      markLocalChange()
      setOpened(current => current && { ...current, catalog: { ...current.catalog, spaces } })
    }} />
    {closeError && <div className="toast toast-error" role="alert">
      <span>有修改还没保存。请重试保存后再关闭。</span>
      <button type="button" className="icon-button" aria-label="关闭通知" onClick={() => setCloseError(false)}><X size={15} /></button>
    </div>}
  </>
}

export default App
