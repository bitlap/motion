import { storageSyncScope } from '../sync/objectStorage'
import { pendingFile } from '../sync/file-transfer'
import { lazy, Suspense } from 'react'
import type { FileCommands } from '../files/FileBrowser'
import { forgetFiles, recordFiles } from '../files/operations'
import { useLinkedFiles } from '../files/useLinkedFiles'
import { freezeReferences } from '../files/references'
import { indexWorkspace } from './tools/workspace-index'
import { connectHost, supportsWebHost } from '../../platform/desktop/webHost'
import { hosted, watch, signOut } from '../../platform/web/client'
import { flushDrafts, queueDraft } from '../files/drafts'
import { TASKS_ID, taskId, pageTasks, recordOccurrence } from '../tasks/tasks'
import { FILES_ID } from '../files/parts'
import { storeFile } from '../files/storage'
import { recordBlocks } from '../editor/blocks/block-history'
import { configureClipboard } from '../extensions/clipboard/history'
import { editableBlocks } from '../editor/text/markdown-input'
import { LibraryChoice } from '../../platform/desktop/LibraryChoice'
import { isMacAppStore, isMacDesktop } from '../../platform/runtime'
import { reauthorizeStoreDirectory } from '../data/storage'
import { exportFile } from '../data/archive/export'
import { useMacMenu } from '../../platform/desktop/useMacMenu'
import { watchWorkspaceLifecycle } from '../../platform/lifecycle'
import { getLanguagePreference, setLocale, useLocale, useTranslation } from '../i18n'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { ChevronRight, CircleCheck, House, Star, X } from 'lucide-react'
import { exportArchive, exportPageCsv, exportPageMarkdown, type ImportResult } from '../data/archive/archive'
import { keepPreviousPageVersion, savePageVersion } from '../data/page-versions'
import { SyncManager } from '../sync/SyncManager'
import './tools/management.css'
import { CloudSyncStatus } from '../sync/CloudSyncPanels'
import { CellEditor, DatabaseView } from '../database/Database'
import { DatabaseBlock } from '../database/DatabaseBlock'
import { documentFont, DocumentMenu } from '../editor/document/DocumentMenu'
import { DocumentOutline } from '../editor/document/DocumentOutline'
import { RemoteImage } from '../editor/media/RemoteImage'
import { useAssetUrl } from '../editor/media/asset-url'
import { Editor } from '../editor/Editor'
import { CreatePanel } from './pages/CreatePanel'
import { createTypedPage } from './pages/create-page'
import { remapBlockPageLinks } from '../data/page-links'
import { documentLayout, revealSection, toggleHeading } from '../editor/sections/section-layout'
import { IconPicker } from '../ui/IconPicker'
import { blockAssetIds, accessiblePages, dateKey, ancestry, createEmptyWorkspace, defaultSpaceId, headingLevel, key, newPage, now, pageOutlineSide, pageTextSize, revisePage, titleOf, type Block, type Cell, type Database, type Page, type PageAppearance, type PageVersion, type ProjectSpace, type SpaceCatalog, type SpaceDetails, type Workspace } from '../data/model'
import { PageMovePanel } from './pages/PageMovePanel'
import { restoreTrashedPage } from './pages/restore-pages'
import { subtreeIds, placeFiles, placePage, purgeTrashedPages, selectionRoots, trashSelectedPages, type Placement } from './navigation/page-tree'
import { applyTheme, loadPreferences, savePreferences, systemTheme, type Preferences } from '../ui/preferences'
import { DeleteSpacePanel, SpaceEditor, SpaceSwitcher } from './spaces/ProjectSpaces'
import { Backups } from './tools/Backups'
import { SettingsPanel, type SettingsSection } from './tools/Settings'
import { Sidebar } from './navigation/Sidebar'
import { ArchivePanel } from './tools/ArchivePanel'
import { BreadcrumbTitle } from './navigation/BreadcrumbTitle'
import { TrashPanel } from './pages/TrashPanel'
import { installSyncedWorkspace, moveBetweenProjects, openProject, projectSession, type ProjectSession } from './spaces/spaces'
import { changeDesktopDirectory, deleteProjectSpace, isDesktop, isNative, isMobile, loadNativeStorage, loadSpaces, saveNativeTheme, saveSpaceDetails, saveSpaceDeletion, saveSyncedSpace, saveWorkspace, selectProjectSpace, writeAsset, type LibraryCandidate, type LibraryDecision, type NativeStorageSettings } from '../data/storage'
import { PageGlyph } from '../ui/primitives'
import type { SyncRepository } from '../sync/sync-spaces'
import { useCloudSync, type CloudSync } from '../sync/useCloudSync'
import { activeTab, initialTabs, makeTab, projectHref, projectRoute, tabPage, updateTabs, type OpenPage, type TabAction, type TabVisit } from './navigation/tabs'
import { defaultSidebarWidth, SidebarResize, WindowTabs } from './navigation/WorkspaceChrome'
import { useSoftwareUpdate } from '../../platform/desktop/SoftwareUpdate'
import { WorkspaceSearch, type SearchJump, type SearchScope } from './tools/WorkspaceSearch'
import { PageHistory } from './pages/PageHistory'
import { PagePrint, type DocumentPrint } from './pages/PagePrint'
import { useTaskReminders } from '../tasks/useTaskReminders'
import { useCalendarWorkspace } from '../extensions/calendar-workspace'
import { useHolidayNotifications } from '../extensions/calendar-reminders'
import { lunarDate } from '../extensions/calendar-labels'
import { ExtensionsPanel } from '../extensions/Extensions'
import { defaults, loadExtensionPreferences, type ExtensionPreferences, type ExtensionId } from '../extensions/preferences'
import './navigation/data-workspace.css'

const ExportPanel = lazy(() => import('./tools/ExportPanel').then(m => ({ default:m.ExportPanel })))
type Overlay = { kind: 'trash' | 'archive' }
  | { kind:'export'; format: import('../data/archive/portable').Format }
  | { kind: 'extensions'; selected?: ExtensionId }
  | { kind: 'search'; scope: SearchScope }
  | { kind: 'sync-manager'; extension?: boolean }
  | { kind: 'settings'; section: SettingsSection; child?: 'backups' | 'archive' | 'sync-manager' }
  | { kind: 'space-editor'; space?: ProjectSpace }
  | { kind: 'delete-space'; space: ProjectSpace }
  | { kind: 'new'; parentId: string | null } | { kind: 'page-icon' | 'history'; pageId: string }
  | { kind: 'move'; ids: string[] }
type Notice = { id: string; message: string; error?: boolean }

const noHeadingsFolded: ReadonlySet<string> = new Set()
const noBlocks: Block[] = []

const TaskCenter = lazy(() => import('../tasks/TaskCenter'))
const FileBrowser = lazy(() => import('../files/FileBrowser'))

function DocumentCover({ page, workspace, save }: { page: Page; workspace: Workspace; save?: (file: File) => Promise<void> }) {
  const url = useAssetUrl(page.coverAsset, page.coverAsset && workspace.assets[page.coverAsset]?.type)
  if (url) return <div className="cover-art"><img className="cover-photo" src={url} alt="" /></div>
  if (!page.coverAsset && page.coverUrl && /^https:\/\/app\.notion\.com\/images\/page-cover\/[\w.-]+$/i.test(page.coverUrl)) {
    return <div className="cover-art">
      <RemoteImage key={page.coverUrl} src={page.coverUrl} alt="" save={save} />
    </div>
  }
  return <div className="cover-art" aria-hidden="true">
    <div className="cover-glow" />
    {Array.from({ length: 12 }, (_, index) => <span key={index} style={{ '--ring': index } as React.CSSProperties} />)}
    <i className="cover-core" />
    <i className="cover-orbit" />
  </div>
}

function DocumentTitle({ page, change }: { page: Page; change: (title: string) => void }) {
  const t = useTranslation()
  return <div className="document-title-frame">
    <span aria-hidden="true" className="document-title title-measure">{page.title || t('未命名页面')}</span>
    <textarea aria-label={t('页面标题')} className="document-title" rows={1} value={page.title} placeholder={t('未命名页面')} spellCheck={false}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
        event.preventDefault()
        if (page.blocks.every(item => item.kind === 'text' && !item.text)) {
          event.currentTarget.closest('.document')?.querySelector<HTMLElement>('[data-editor-entry] .inline-block-input')?.focus()
        }
      }}
      onChange={event => change(event.target.value.replace(/[\r\n]+/g, ' '))} />
  </div>
}

type OpenProject = { catalog: SpaceCatalog; session: ProjectSession; entry?: TabAction }

function WorkspaceView({ restoreSpace, catalog, session, entry, switching, selectSpace, createSpace, deleteSpace, editSpace, cloud,
  settingsRequested, onSettingsOpened,
  loadSpace, getSession, moveToSpace, followPage, display, persistDisplay, storage, moveStorage, checkForUpdates }: OpenProject & {
  restoreSpace:(name:string,workspace:Workspace)=>Promise<void>
  switching: boolean; selectSpace: (id: string) => Promise<void>; createSpace: (details: SpaceDetails) => Promise<void>
  deleteSpace: (id: string, name: string) => Promise<void>
  settingsRequested: boolean; onSettingsOpened: () => void
  editSpace: (id: string, details: SpaceDetails) => Promise<void>
  cloud: CloudSync
  getSession: (id: string) => Promise<ProjectSession>
  loadSpace: (id: string) => Promise<Workspace>
  moveToSpace: (ids: string[], parentId: string | null, targetSpaceId: string) => Promise<void>
  followPage: (id: string, newTab: boolean, foreground: boolean, targetSpace?: string, jump?: SearchJump) => Promise<string | undefined>
  display: Preferences; persistDisplay: (value: Preferences) => Promise<void>
  storage?: NativeStorageSettings; moveStorage: (directory: string) => Promise<void>
  checkForUpdates: () => void
}) {
  const t = useTranslation()
  const spaceId = catalog.activeId
  const space = catalog.spaces.find(item => item.id === spaceId)!
  const { workspace, saveStatus } = useSyncExternalStore(session.subscribe, session.snapshot)
  useEffect(() => {
    if (workspace.pages.length < 100 || saveStatus !== 'saved') return
    const control = new AbortController()
    const timer = window.setTimeout(() => {
      void indexWorkspace(workspace, control.signal).catch(() => {})
    }, 900)
    return () => { clearTimeout(timer); control.abort() }
  }, [workspace, saveStatus])
  const { commit } = session
  const [taskSelection, selectTask] = useState<{ tabId: string; id: string }>()
  const [today, setToday] = useState(() => dateKey(new Date()))
  useEffect(() => {
    const refresh = () => setToday(dateKey(new Date()))
    const timer = window.setInterval(refresh, 60_000)
    window.addEventListener('focus', refresh)
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [])
  const [tabState, dispatchTab] = useReducer(updateTabs, entry, action => {
    const previous = session.tabs ?? initialTabs(null)
    if (!session.tabs && action?.type === 'follow') return initialTabs(action.pageId)
    return { ...(action ? updateTabs(previous, action) : previous), pushUrl: false }
  })
  const selectedTab = activeTab(tabState)
  const active = tabPage(selectedTab)
  const [overlay, setOverlay] = useState<Overlay>()
  useEffect(() => {
    if (!settingsRequested) return
    setOverlay({ kind: 'settings', section: 'general' })
    onSettingsOpened()
  }, [settingsRequested, onSettingsOpened])
  const [notice, setNotice] = useState<Notice>()
  useEffect(() => {
    // 首次示例随界面语言切换；正常编辑仍由 session 移除 starter 标记。
    void session.localizeStarter().catch(() => setNotice({ id: key(), message: t('无法保存，请重试'), error: true }))
  }, [session, t])
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [sidebarWidth, setSidebarWidth] = useState(defaultSidebarWidth)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [favoritePulse, setFavoritePulse] = useState<string>()
  const [pageMenu, setPageMenu] = useState(false)
  const [extensions, setExtensions] = useState<ExtensionPreferences | undefined>(() => isMacDesktop ? undefined : defaults())
  const locale = useLocale()
  const calendar = isMacDesktop && !extensions?.errors.calendar ? extensions?.calendar : undefined
  const calendarEnabled = !!calendar && !!extensions?.enabled.calendar
  const reportDesktopError = useCallback((message:string) => setNotice({id:key(),message,error:true}),[])
  useHolidayNotifications(calendar, calendarEnabled, locale, today, reportDesktopError)
  useEffect(() => {
    if (!isMacDesktop || !extensions || extensions.errors.calendar) return
    let active = true
    const appearance = extensions.calendar.appearance
    const config = { enabled: calendarEnabled, settings: extensions.calendar, locale, space:spaceId,
      lunar:lunarDate(new Date(today+'T12:00:00'))?.full ?? '',
      theme: !appearance || appearance==='app' ? display.theme : appearance }
    void invoke('set_macos_calendar', {config}).catch(async reason => {
      if (!active) return
      if (reason === 'shortcut') {
        reportDesktopError('快捷键不可用，请换一个组合')
        await invoke('set_macos_calendar',{config:{...config,settings:{...config.settings,shortcut:''}}}).catch(()=>reportDesktopError('无法更新菜单栏日历，请重试'))
      } else reportDesktopError('无法更新菜单栏日历，请重试')
    })
    return () => { active = false }
  }, [extensions, locale, display.theme, today, spaceId, calendarEnabled, reportDesktopError])
  useEffect(() => {
    if (!isMacDesktop) return
    let active = true
    const showError = () => setNotice({ id: key(), message: '无法更新剪贴板历史', error: true })
    void loadExtensionPreferences().then(prefs => {
      if (!active) return
      setExtensions(prefs)
      const problem = prefs.errors.clipboard || prefs.errors.calendar
      if (problem) setNotice({ id: key(), message: problem, error: true })
      if (prefs.errors.clipboard) return
      const { clipboard, enabled } = prefs
      void configureClipboard(clipboard, !!enabled.clipboard, { activating: true }).then(fallback => {
        if (!active || !fallback) return
        setExtensions(current => current === prefs ? { ...prefs, clipboard: fallback } : current)
        setNotice({ id: key(), message: '剪贴板历史已启用。冲突的快捷键已停用，请在设置中重新选择。', error: true })
      }).catch(e => {
        if (e !== 'shortcut') return showError()
        setNotice({ id: key(), message: '快捷键不可用，请换一个组合', error: true })
        void configureClipboard({ ...clipboard, shortcut: null, nextShortcut: '' }, !!enabled.clipboard).catch(showError)
      })
    })
    const refreshPreferences = () => void loadExtensionPreferences().then(next => { if (active) setExtensions(next) })
    window.addEventListener('motion-extension-settings', refreshPreferences)
    const pasteFailure = getCurrentWindow().listen('clipboard-paste-failed', () =>
      setNotice({ id: key(), message: '未发送粘贴，队列已保留。请检查原输入框和辅助功能权限。', error: true }))
    const failure = getCurrentWindow().listen('clipboard-error', showError)
    const unlisten = getCurrentWindow().listen<string>('motion-open-extensions', event =>
      setOverlay({ kind: 'extensions', selected: event.payload === 'clipboard' ? 'clipboard' : 'calendar' }))
    void unlisten.catch(console.error)
    return () => {
      active = false
      window.removeEventListener('motion-extension-settings', refreshPreferences)
      void unlisten.then(release => release(), () => undefined)
      void pasteFailure.then(release => release(), () => undefined)
      void failure.then(release => release(), () => undefined)
    }
  }, [])
  useEffect(() => {
    // 管理页面接替导航，避免手机上出现侧栏、菜单和弹窗层层叠加。
    if (overlay) {
      setMobileOpen(false)
      setPageMenu(false)
    }
  }, [overlay])
  const [print, setPrint] = useState<(DocumentPrint & { id: string })>()
  const [editorReset, resetEditor] = useReducer((count: number) => count + 1, 0)
  const [pageFolds, setPageFolds] = useState<ReadonlyMap<string, ReadonlySet<string>>>(() => new Map())
  const [searchJumpCount, refreshSearchJump] = useReducer((count: number) => count + 1, 0)
  const fileCommands = useRef<FileCommands>(null)
  const [fileDirty, setFileDirty] = useState(false)
  function leaveFile(next: () => void) {
    if (fileCommands.current) fileCommands.current.leave(next)
    else next()
  }
  const layout = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const scrollPositions = useRef(new Map<string, Map<string, { left: number; top: number }>>())

  const inform = (message: string, error = false) => setNotice({ id: key(), message, error })
  useEffect(() => {
    if (!supportsWebHost) return
    const notify = (event: Event) => inform(t((event as CustomEvent<string>).detail), true)
    window.addEventListener('motion-host-error', notify)
    return () => window.removeEventListener('motion-host-error', notify)
  }, [t])
  const close = () => setOverlay(undefined)
  // 设置保持挂载，保留未提交的输入、滚动位置和原生 dialog 的焦点恢复。
  const settingsChild = overlay?.kind === 'settings' ? overlay.child : undefined
  const closeChild = () => setOverlay(previous => previous?.kind === 'settings'
    ? { kind: 'settings', section: previous.section } : undefined)
  async function changeDisplay(next: Preferences) {
    try {
      await persistDisplay(next)
    } catch {
      inform(t('无法保存显示设置，请重试'), true)
    }
  }
  function pageTransition() {
    setPageMenu(false)
    setMobileOpen(false)
  }
  const navigate = (id: string, gesture?: Parameters<OpenPage>[1], jump?: SearchJump) => {
    // 菜单显式指定打开方式，不模拟平台相关的键盘组合键。
    const newTab = !!(gesture?.newTab || gesture?.metaKey || (gesture?.ctrlKey && !/mac/i.test(navigator.platform)))
    const foreground = gesture?.foreground ?? (!newTab || !!gesture?.shiftKey)
    const open = () => {
      const latest = session.snapshot().workspace
      if (gesture?.blockId) jump = { pageId: id, blockId: gesture.blockId }
      if (id !== FILES_ID && id !== TASKS_ID && !accessiblePages(latest.pages).some(page => page.id === id)) {
        void followPage(id, newTab, foreground, undefined, jump).then(spaceName => {
          if (!spaceName) inform(t('页面不存在或已移入回收站'), true)
          else if (!foreground) inform(t('已在「{0}」打开新标签', spaceName))
        }, () => inform(t('无法打开页面'), true))
        pageTransition()
        return
      }
      if (newTab) {
        const tab = makeTab(id)
        if (jump) session.searchJumps.set(tab.id, jump)
        dispatchTab({ type: 'open', tab, foreground })
      } else {
        if (jump) { session.searchJumps.set(selectedTab.id, jump); refreshSearchJump() }
        if (id !== (active ?? latest.homeId)) dispatchTab({ type: 'navigate', id })
      }
      pageTransition()
    }
    if (newTab && !foreground) open()
    else leaveFile(open)
  }

  function toggleSidebar() {
    if (window.matchMedia('(max-width: 640px)').matches) setMobileOpen(previous => !previous)
    else setSidebarOpen(previous => !previous)
  }

  function searchWorkspace(scope: SearchScope) {
    const fileSearch = layout.current?.querySelector<HTMLInputElement>('.sf-search input, .task-search input')
    if (scope === 'page' && fileSearch && !document.querySelector('dialog[open]')) {
      fileSearch.focus()
      fileSearch.select()
      return
    }
    setOverlay(previous => previous?.kind === 'search' && previous.scope === scope ? undefined : { kind: 'search', scope })
  }

  useEffect(() => {
    const routeChange = () => {
      const route = projectRoute()
      if ((route?.spaceId ?? defaultSpaceId) !== spaceId) return
      const visit = window.history.state?.motionVisit
      leaveFile(() => {
        dispatchTab({ type: 'follow', pageId: route?.pageId ?? null, visit })
        pageTransition()
      })
    }
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if ((event.metaKey || event.ctrlKey) && event.code === 'Comma') {
        event.preventDefault()
        setOverlay(previous => previous?.kind === 'settings' ? undefined : { kind: 'settings', section: 'general' })
      }
      const findKey = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && (findKey === 'k' || findKey === 'f')) {
        event.preventDefault()
        searchWorkspace(findKey === 'f' && !event.shiftKey ? 'page' : 'all')
      }
      if ((event.metaKey || event.ctrlKey) && event.code === 'Backslash') {
        event.preventDefault()
        toggleSidebar()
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

  const visible = useMemo(() => accessiblePages(workspace.pages, true), [workspace.pages])
  const available = useMemo(() => visible.filter(p => !p.taskRecord), [visible])
  const dueCount = useMemo(() => {
    let count = 0
    for (const p of visible) {
      for (const task of pageTasks(p)) if (!task.item.checked && task.data.due && task.data.due <= today) count++
    }
    return count
  }, [visible, today])
  const pageById = new Map(available.map(item => [item.id, item]))
  const iconPage = overlay?.kind === 'page-icon' ? pageById.get(overlay.pageId) : undefined
  pageById.set(TASKS_ID, { id: TASKS_ID, title: t('待办'), icon: 'to-do', blocks: [], parentId: null, updatedAt: '', favorite: false })
  pageById.set(FILES_ID, { id: FILES_ID, title: t('文件'), icon: 'folder-open', blocks: [], parentId: null, updatedAt: '', favorite: false })
  const home = pageById.get(workspace.homeId) ?? available[0]
  const page = active === null ? home : pageById.get(active)
  const browsing = page?.id === FILES_ID || !!page?.fileKind
  const tasksOpen = page?.id === TASKS_ID
  const dataPage = !!(tasksOpen || browsing || page?.sheet || page?.database)
  const view = page?.database?.view
  useLayoutEffect(() => {
    const body = scroll.current
    if (!body) return
    const positions = scrollPositions.current.get(selectedTab.id)
    for (const element of [body, ...body.querySelectorAll<HTMLElement>('[data-workspace-scroll]')]) {
      const position = positions?.get(JSON.stringify([active, element.dataset.workspaceScroll]))
      element.scrollTo(position?.left ?? 0, position?.top ?? 0)
    }
  }, [active, selectedTab.id, view])
  const currentEdit = page && session.editHistory.get(page.id)?.current
  const blocks = useMemo(() => page?.blocks && page.blocks === currentEdit ? page.blocks :
    editableBlocks(page?.blocks ?? noBlocks), [page?.blocks, currentEdit])
  const [requestedFiles, requestFiles] = useState(false)
  const linked = useLinkedFiles(spaceId, catalog.spaces, loadSpace, workspace, available,
    requestedFiles || browsing || overlay?.kind === 'export' || blocks.some(b => b.target || b.text.includes('motion-page:')), cloud.lastSync)
  const sections = useMemo(() => documentLayout(blocks), [blocks])
  const headings = useMemo(() => sections.rows.flatMap(row => row.columns.flat()).filter(item => headingLevel(item.kind)), [sections])
  const pageFoldKey = `${selectedTab.id}:${page?.id ?? ''}`
  const folded = pageFolds.get(pageFoldKey) ?? noHeadingsFolded
  const changeFolds = useCallback((change: (previous: ReadonlySet<string>) => ReadonlySet<string>) => {
    setPageFolds(previous => {
      const old = previous.get(pageFoldKey) ?? noHeadingsFolded
      const next = change(old)
      if (next === old) return previous
      const pages = new Map(previous)
      if (next.size) pages.set(pageFoldKey, next)
      else pages.delete(pageFoldKey)
      return pages
    })
  }, [pageFoldKey])
  const revealBlock = useCallback((id: string) => {
    changeFolds(previous => revealSection(previous, sections.owners.get(id)))
  }, [changeFolds, sections])
  useLayoutEffect(() => {
    const jump = session.searchJumps.get(selectedTab.id)
    if (taskSelection && (page?.id !== TASKS_ID || taskSelection.tabId !== selectedTab.id)) selectTask(undefined)
    if (!jump || jump.pageId !== page?.id) return
    session.searchJumps.delete(selectedTab.id)
    if (jump.pageId === TASKS_ID) {
      selectTask(jump.taskId ? { tabId: selectedTab.id, id: jump.taskId } : undefined)
      return
    }
    const { blockId } = jump
    const target = blockId && scroll.current?.querySelector(`#${CSS.escape(`block-${blockId}`)}`)
    if (!target) {
      if (blockId) inform(t('未找到原段落'), true)
      scroll.current?.scrollTo(0, 0)
      return
    }
    revealBlock(blockId)
    let timeout: number | undefined
    const frame = requestAnimationFrame(() => {
      target.scrollIntoView({ block: 'center' })
      target.classList.add('search-hit')
      timeout = window.setTimeout(() => target.classList.remove('search-hit'), 2400)
    })
    return () => { cancelAnimationFrame(frame); window.clearTimeout(timeout); target.classList.remove('search-hit') }
  }, [page?.id, selectedTab.id, searchJumpCount, session])
  const chain = tasksOpen ? [page!] : browsing ? [pageById.get(FILES_ID)!, ...ancestry(page!.id, available)] : page ? ancestry(page.id, available) : []
  const parent = page?.parentId ? available.find(item => item.id === page.parentId) : undefined
  const children = available.filter(item => item.parentId === page?.id && !item.row)
  const row = page?.row ? parent?.database?.rows.find(item => item.pageId === page.id) : undefined
  const showOutline = !!page && !page.database && !page.sheet && (page.showOutline ?? (headings.length > 0))
  const editingPageId = page?.id
  const blockHistory = useMemo(() => session.editHistory.get(editingPageId ?? '') ?? { past: [], future: [] }, [editingPageId, editorReset, session])

  function patchPage(id: string, change: (previous: Page) => Page) {
    return commit(latest => ({ ...latest, pages: latest.pages.map(item => item.id === id
      ? revisePage(item, keepPreviousPageVersion(item, change(item))) : item) }))
  }

  function checkpointPage(id: string) {
    return commit(latest => ({ ...latest, pages: latest.pages.map(item => item.id === id ? savePageVersion(item) : item) }))
  }

  async function restorePageVersion(id: string, version: PageVersion) {
    await commit(latest => {
      if (!accessiblePages(latest.pages).some(item => item.id === id)) throw new Error(t('无法打开页面'))
      return { ...latest, pages: latest.pages.map(item => item.id === id ? revisePage(item, {
        ...savePageVersion(item), title: version.title, blocks: version.blocks,
      }) : item) }
    })
    session.editHistory.delete(id)
    resetEditor()
    inform(t('已恢复页面版本'))
  }

  async function downloadPage(id: string, format: 'markdown' | 'csv' = 'markdown') {
    try {
      const current = session.snapshot().workspace
      const item = current.pages.find(candidate => candidate.id === id)
      if (!item) throw new Error()
      const { filename, blob } = format === 'csv' ? exportPageCsv(item, current) : await exportPageMarkdown(item, current)
      if (!await exportFile(blob, filename, true)) return
      inform(t('页面已导出'))
    } catch { inform(t('无法导出页面，请重试'), true) }
  }

  function setPageAppearance(id: string, appearance: PageAppearance) {
    void commit(latest => ({ ...latest, pages: latest.pages.map(item => item.id === id ? { ...item, ...appearance } : item) }))
      .catch(() => inform(t('无法保存页面显示设置，请重试'), true))
  }

  async function pinAndTrash(ids: string[]) {
    await cloud.changeLocalSpaces(async () => {
      const snapshot = session.snapshot().workspace
      const selected = subtreeIds(snapshot.pages, ids)
      const files = new Map(accessiblePages(snapshot.pages).filter(p => selected.has(p.id) && p.fileKind === 'file').map(p => [p.id, p]))
      // 先持久化每个来源的固定版本，任一空间失败就不执行删除。
      for (const space of catalog.spaces) {
        const origin = await getSession(space.id)
        await origin.commit(w => {
          const next = freezeReferences(w, files)
          const assets = { ...w.assets }
          let changed = false
          next.pages.forEach((p,i) => {
            if (p === w.pages[i]) return
            changed = true
            origin.editHistory.delete(p.id)
            for (const id of blockAssetIds(p.blocks)) if (!assets[id] && snapshot.assets[id]) assets[id] = snapshot.assets[id]
          })
          return changed ? { ...next, assets } : w
        })
      }
      const current = session.snapshot().workspace
      if (current.pages.some(p => files.has(p.id) && files.get(p.id) !== p)) throw new Error(t('文件已变化，请重新打开'))
      await trashPages(ids)
    })
  }

  async function trashPages(ids: string[]) {
    const current = session.snapshot().workspace
    const selected = new Set(ids)
    if (selected.has(current.homeId)) return
    const viewing = active && ancestry(active, current.pages).find(item => selected.has(item.id))
    try {
      const saved = current.pages.some(p => p.fileKind && selected.has(p.id))
        ? recordFiles(commit, latest => trashSelectedPages(latest, ids))
        : commit(latest => trashSelectedPages(latest, ids))
      if (viewing) navigate(viewing.parentId ?? (viewing.fileKind ? FILES_ID : current.homeId))
      setPageMenu(false)
      await saved
      inform(t('已移入回收站'))
    } catch { inform(t('无法保存，请重试'), true) }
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
        // 只清理已提交永久删除的本机草稿，移入回收站时仍允许恢复。
        const removed = previous.pages.filter(p => p.fileKind && !remaining.has(p.id))
        forgetFiles(commit, new Set(removed.map(p => p.id)))
        for (const page of removed) if (page.fileKind === 'file') queueDraft(page.id, null)
        if (removed.length) await flushDrafts().catch(() => inform(t('无法清理本机草稿'), true))
      } finally { reservation.release() }
    })
  }

  function placeTreePage(id: string, target: Placement) {
    try { void commit(latest => placePage(latest, id, target)).catch(() => inform(t('无法保存目录顺序，请重试'), true)) }
    catch (failure) { inform(failure instanceof Error ? failure.message : t('无法移动页面'), true) }
  }

  function appendPage(next: Page) {
    return commit(latest => ({ ...latest, pages: [...latest.pages, next] }))
  }

  function create(next: Page) {
    void appendPage(next).catch(() => inform(t('无法保存页面，请重试'), true))
    close()
    navigate(next.id)
  }

  useTaskReminders(catalog.spaces, getSession, locale, today, reportDesktopError, async (target, id) => {
    const jump = { pageId: TASKS_ID, taskId: id }
    if (target === spaceId) {
      if (!visible.some(p => pageTasks(p).some(task => task.id === id))) return reportDesktopError('待办不存在或已删除')
      close()
      navigate(TASKS_ID, undefined, jump)
    } else if (!await followPage(TASKS_ID, false, true, target, jump)) {
      reportDesktopError('待办不存在或已删除')
    }
  })

  useCalendarWorkspace(calendarEnabled,session,task=>{
    close()
    if (task.page.taskRecord) navigate(TASKS_ID,undefined,{pageId:TASKS_ID,taskId:task.id})
    else navigate(task.page.id,{blockId:task.item.id})
  },date=>{
    const existing = available.find(p=>p.title===date && !p.sheet && !p.database && !p.fileKind && !p.row)
    close()
    if(existing) navigate(existing.id)
    else create(newPage(null,date))
  })

  function addRecord(id: string, values: Record<string, Cell> = {}, openRecord = true) {
    const record = { ...newPage(id), row: true }
    void commit(latest => {
      if (!latest.pages.some(item => item.id === id && !item.deleted && item.database)) return latest
      return {
        ...latest,
        pages: [...latest.pages.map(item => item.id === id && item.database
          ? revisePage(item, { ...item, database: { ...item.database, rows: [...item.database.rows, { pageId: record.id, values }] } })
          : item), record],
      }
    }).catch(() => inform(t('无法保存页面，请重试'), true))
    if (openRecord) navigate(record.id)
  }

  function databaseActions(sourceId: string, embedded = false) {
    return {
      update: (apply: (database: Database) => Database) => patchPage(sourceId, value =>
        value.database ? { ...value, database: apply(value.database) } : value),
      open: navigate,
      add: (values?: Record<string, Cell>) => addRecord(sourceId, values, !embedded),
      rename: (id: string, title: string) => patchPage(id, value => ({ ...value, title })),
    }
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

  async function addAttachment(file: File, asFile = false) {
    const inline = !asFile && file.type.startsWith('image/')
    const { id, asset } = await storeFile(file, inline)
    await commit(latest => ({ ...latest, assets: { ...latest.assets,
      [id]: inline && latest.assets[id]?.parts ? asset : latest.assets[id] ?? asset } }))
    return id
  }

  async function applyImport(result: ImportResult) {
    const original = session.snapshot().workspace
    if (result.restoreFiles) await result.restoreFiles(writeAsset)
    for (const [id, bytes] of result.assetFiles) await writeAsset(id, bytes)
    if (result.snapshot) {
      await commit(latest => {
        if (latest !== original) throw new Error(t('本机页面在同步期间发生了变化，请重试'))
        return result.snapshot!
      })
      navigate(result.snapshot.homeId)
      return result.snapshot.pages.length
    }
    let fresh: Page[] = []
    await commit(latest => {
      const ids = new Set(latest.pages.map(item => item.id))
      fresh = result.pages.filter(item => !ids.has(item.id))
      return { ...latest, pages: [...latest.pages, ...fresh], assets: { ...result.assets, ...latest.assets } }
    })
    if (fresh[0]) navigate(fresh[0].id)
    return fresh.length
  }

  async function makeBackup() {
    const filename = `Motion-${new Date().toISOString().slice(0, 10)}.zip`
    const snapshot = session.snapshot().workspace
    if (isDesktop && cloud.config) {
      const scope = storageSyncScope(cloud.config)
      for (const [id, asset] of Object.entries(snapshot.assets)) {
        if (asset.parts && localStorage.getItem(pendingFile(scope, id))) {
          await (await import('../files/offline')).ensureOffline(id, asset)
        }
      }
    }
    if (Object.values(snapshot.assets).reduce((n, asset) => n + asset.size, 0) > 128 * 1024 ** 2) {
      if (!isDesktop) throw new Error(t('请在桌面端导出大型备份'))
      return invoke<boolean>('save_space_backup', { manifest: JSON.stringify(snapshot) })
    }
    const archive = await exportArchive(snapshot)
    return exportFile(archive, filename)
  }

  function duplicate(item: Page) {
    const original = session.snapshot().workspace
    const subtree = original.pages.filter(candidate => ancestry(candidate.id, original.pages).some(ancestor => ancestor.id === item.id) && !candidate.deleted)
    const map = new Map(subtree.map(candidate => [candidate.id, key()]))
    const anchors = new Map(subtree.map(page => [page.id, new Map(page.blocks.map(item => [item.id, key()]))]))
    const duplicates = subtree.map(candidate => ({
      ...candidate, id: map.get(candidate.id)!, parentId: candidate.parentId ? map.get(candidate.parentId) ?? candidate.parentId : null,
      title: candidate.id === item.id ? t('{0} 副本', titleOf(candidate)) : candidate.title,
      blocks: candidate.blocks.map(entry => ({ ...remapBlockPageLinks(entry, map, anchors), id: anchors.get(candidate.id)!.get(entry.id)! })),
      favorite: false, updatedAt: now(), revision: 1, versions: undefined, syncConflict: undefined,
      database: candidate.database ? { ...candidate.database, rows: candidate.database.rows.flatMap(record => map.has(record.pageId) ? [{ ...record, pageId: map.get(record.pageId)! }] : []) } : undefined,
    }))
    void commit(latest => ({
      ...latest,
      pages: [...latest.pages.map(candidate => {
        if (!item.row || item.parentId !== candidate.id || !candidate.database) return candidate
        const record = candidate.database.rows.find(entry => entry.pageId === item.id)
        return record ? revisePage(candidate, { ...candidate, database: { ...candidate.database, rows: [...candidate.database.rows, { ...record, pageId: map.get(item.id)! }] } }) : candidate
      }), ...duplicates],
    })).then(() => inform(t('已创建副本')), () => inform(t('无法保存副本，请重试'), true))
    navigate(map.get(item.id)!)
  }

  async function saveNow() {
    try {
      if (session.snapshot().saveStatus === 'error') await commit(latest => latest)
      await session.settle()
      inform(t('已保存'))
    } catch { inform(t('无法保存，请重试'), true) }
  }

  function addTab() {
    leaveFile(() => dispatchTab({ type: 'open', tab: makeTab(home?.id ?? null), foreground: true }))
    pageTransition()
  }
  function closeTab(id: string) {
    function remove() {
      scrollPositions.current.delete(id)
      session.searchJumps.delete(id)
      dispatchTab({ type: 'close', id })
      pageTransition()
    }
    if (id === selectedTab.id) leaveFile(remove)
    else remove()
  }
  function activateTab(id: string) {
    if (id !== selectedTab.id) leaveFile(() => dispatchTab({ type: 'select', id }))
    pageTransition()
  }
  function cycleTab(offset: number) {
    const { tabs } = tabState
    const index = tabs.indexOf(selectedTab)
    activateTab(tabs[(index + offset + tabs.length) % tabs.length].id)
  }
  function step(offset: -1 | 1) {
    leaveFile(() => dispatchTab({ type: 'step', offset }))
    pageTransition()
  }
  const canGoBack = selectedTab.cursor > 0
  const canGoForward = selectedTab.cursor < selectedTab.visits.length - 1
  const multipleTabs = tabState.tabs.length > 1
  const currentPage = !tasksOpen && !browsing ? page : undefined
  useMacMenu(overlay || switching || print ? {} : {
    'new-page': () => setOverlay({ kind: 'new', parentId: null }),
    'new-space': () => leaveFile(() => setOverlay({ kind: 'space-editor' })),
    'new-folder': browsing ? () => fileCommands.current?.createFolder() : undefined,
    'import-files': browsing ? () => void fileCommands.current?.upload(false) : undefined,
    'import-folder': browsing ? () => void fileCommands.current?.upload(true) : undefined,
    'new-tab': addTab,
    save: browsing && fileDirty ? () => fileCommands.current?.save() : currentPage && saveNow,
    'close-tab': multipleTabs ? () => closeTab(selectedTab.id) : undefined,
    'prev-tab': multipleTabs ? () => cycleTab(-1) : undefined,
    'next-tab': multipleTabs ? () => cycleTab(1) : undefined,
    archive: () => setOverlay({ kind: 'archive' }),
    'export-pdf': currentPage && (() => setPrint({ id: key(), page: currentPage, workspace })),
    'export-markdown': currentPage && (() => setOverlay({kind:'export',format:'md'})),
    'export-csv': currentPage && (currentPage.sheet || currentPage.database) ? () => void downloadPage(currentPage.id, 'csv') : undefined,
    history: currentPage && (() => setOverlay({ kind: 'history', pageId: currentPage.id })),
    find: page && (() => searchWorkspace('page')),
    search: () => searchWorkspace('all'),
    sidebar: toggleSidebar,
    extensions: extensions && (() => setOverlay({ kind: 'extensions' })),
    back: canGoBack ? () => step(-1) : undefined,
    forward: canGoForward ? () => step(1) : undefined,
    home: home && (() => navigate(home.id)),
    files: () => navigate(FILES_ID),
    trash: () => setOverlay({ kind: 'trash' }),
    help: () => setOverlay({ kind: 'settings', section: 'help' }),
  })

  const childLinks = children.map(child => <button key={child.id} onClick={event => navigate(child.id, event)}>
    <PageGlyph icon={child.icon} /><span>{titleOf(child)}</span><ChevronRight size={14} />
  </button>)

  return <div ref={layout} className={`workspace ${sidebarOpen ? '' : 'sidebar-collapsed'}`}
    style={{ '--sidebar-width': `${sidebarWidth}px` } as CSSProperties}>
    <WindowTabs native={isMacDesktop} tabs={tabState.tabs} current={selectedTab.id} pages={pageById} home={home}
      sidebarOpen={sidebarOpen} mobileOpen={mobileOpen} toggleSidebar={() => setSidebarOpen(previous => !previous)}
      toggleMobile={() => setMobileOpen(previous => !previous)} canGoBack={canGoBack} canGoForward={canGoForward}
      step={step} activate={activateTab} close={closeTab} add={addTab} />
    <Sidebar dueCount={dueCount} switcher={<SpaceSwitcher catalog={catalog} busy={switching} select={id => leaveFile(() => void selectSpace(id).catch(() => inform(t('无法切换项目空间，请重试'), true)))}
      create={() => leaveFile(() => setOverlay({ kind: 'space-editor' }))} edit={space => setOverlay({ kind: 'space-editor', space })}
      remove={space => setOverlay({ kind: 'delete-space', space })} />}
      pages={available} homeId={workspace.homeId} current={page?.id ?? ''} navigate={navigate} desktopOpen={sidebarOpen} mobileOpen={mobileOpen} closeMobile={() => setMobileOpen(false)}
      search={() => setOverlay({ kind: 'search', scope: 'all' })} create={parentId => setOverlay({ kind: 'new', parentId })}
      move={id => setOverlay({ kind: 'move', ids: [id] })} trash={id => trashPages([id])} duplicate={duplicate} place={placeTreePage}
      showArchive={() => setOverlay({ kind: 'archive' })} showTrash={() => setOverlay({ kind: 'trash' })}
      showSettings={() => setOverlay({ kind: 'settings', section: 'general' })}
      showExtensions={() => setOverlay({ kind: 'extensions' })} />
    <SidebarResize workspace={layout} expanded={sidebarOpen} width={sidebarWidth}
      toggle={() => setSidebarOpen(previous => !previous)}
      change={width => { setSidebarOpen(width !== null); if (width !== null) setSidebarWidth(width) }} />
    <main className="workspace-main">
      <header className="topbar">
        <div className="breadcrumb" aria-label={t('当前位置')}>
          <button className="icon-button" title={t('工作台')} onClick={event => navigate(workspace.homeId, event)}><House size={16} /></button>
          {chain.map((item, index) => {
            const current = index === chain.length - 1
            const editable = current && (item.sheet || !!item.database)
            return <span key={item.id} aria-current={current ? 'page' : undefined} className={editable ? 'data-breadcrumb-current' : undefined}>
              <ChevronRight size={13} />{editable
                ? <BreadcrumbTitle key={selectedTab.id} page={item} editIcon={() => setOverlay({ kind: 'page-icon', pageId: item.id })}
                    rename={title => { void patchPage(item.id, value => ({ ...value, title })).catch(() => inform(t('无法保存页面，请重试'), true)) }} />
                : current ? <strong>{titleOf(item)}</strong> : <button onClick={event => navigate(item.id, event)}>{titleOf(item)}</button>}
            </span>
          })}
        </div>
        <div className="top-actions">
          <button className={`saved-status ${fileDirty ? 'pending' : saveStatus}`} title={fileDirty ? t('保存') : saveStatus === 'error' ? t('重试保存') : t('所有修改保存在本设备')} onClick={() => {
            if (fileDirty) fileCommands.current?.save()
            else if (saveStatus === 'error') void saveNow()
          }}><span /><span>{fileDirty ? t('未保存') : saveStatus === 'saved' ? t('已保存') : saveStatus === 'pending' ? t('保存中') : t('保存失败，点击重试')}</span></button>
          {isNative && <CloudSyncStatus cloud={cloud} open={() => {
            setPageMenu(false)
            setOverlay(cloud.config ? {kind:'sync-manager'} : { kind: 'settings', section: 'sync' })
          }} />}
          {page && !tasksOpen && page.id !== FILES_ID && <button className={`icon-button favorite-toggle ${page.favorite ? 'marked' : ''} ${favoritePulse === page.id ? 'favorite-pulse' : ''}`}
            title={page.favorite ? t('取消收藏') : t('收藏页面')} aria-pressed={page.favorite}
            onAnimationEnd={() => setFavoritePulse(undefined)}
            onClick={event => {
              setFavoritePulse(!page.favorite && event.detail > 0 && !matchMedia('(prefers-reduced-motion: reduce)').matches ? page.id : undefined)
              patchPage(page.id, currentPage => ({ ...currentPage, favorite: !currentPage.favorite }))
            }}><Star size={18} /></button>}
          {page && !tasksOpen && !browsing && <DocumentMenu page={page} pages={available} open={pageMenu} setOpen={setPageMenu} outline={showOutline} navigate={navigate}
            find={() => setOverlay({ kind: 'search', scope: 'page' })}
            setAppearance={value => setPageAppearance(page.id, value)}
            history={() => setOverlay({ kind: 'history', pageId: page.id })}
            exportMarkdown={() => setOverlay({kind:'export',format:'md'})}
            exportHtml={() => setOverlay({kind:'export',format:'html'})} exportPackage={() => setOverlay({kind:'export',format:'package'})}
            exportCsv={page.sheet || page.database ? () => void downloadPage(page.id, 'csv') : undefined}
            exportPdf={() => setPrint({ id: key(), page, workspace })}
            toggleCover={() => { void patchPage(page.id, value => ({ ...value, cover: !value.cover })).catch(() => inform(t('无法保存封面，请重试'), true)) }}
            addChild={() => setOverlay({ kind: 'new', parentId: page.id })} duplicate={() => duplicate(page)}
            move={!page.row && page.id !== workspace.homeId ? () => setOverlay({ kind: 'move', ids: [page.id] }) : undefined}
            trash={page.id !== workspace.homeId ? () => trashPages([page.id]) : undefined} />}
        </div>
      </header>
      {showOutline && page && <DocumentOutline key={`${selectedTab.id}:${page.id}`} side={pageOutlineSide(page)}
        headings={headings} scroll={scroll} reveal={revealBlock} />}
      <div className="workspace-body" id="active-page" role="tabpanel" aria-labelledby={`tab-${selectedTab.id}`} ref={scroll}
        onScrollCapture={event => {
          const element = event.target
          if (!(element instanceof HTMLElement) || (element !== event.currentTarget && !element.hasAttribute('data-workspace-scroll'))) return
          const positions = scrollPositions.current.get(selectedTab.id) ?? new Map()
          positions.set(JSON.stringify([active, element.dataset.workspaceScroll]), { left: element.scrollLeft, top: element.scrollTop })
          scrollPositions.current.set(selectedTab.id, positions)
        }}>
        {tasksOpen ? <Suspense fallback={null}>
          <TaskCenter key={selectedTab.id} session={session} spaces={catalog.spaces} getSession={getSession} today={today}
            initial={taskSelection?.tabId === selectedTab.id ? taskSelection : undefined} open={task => navigate(task.page.id, { blockId: task.item.id })}
            report={() => inform(t('无法读写待办，请重试'), true)} />
        </Suspense> : page && browsing ? <Suspense fallback={null}>
          <FileBrowser linked={linked} pinAndTrash={pinAndTrash} ref={fileCommands} onDirty={setFileDirty} key={page.id} active={page} workspace={workspace} pages={available} cloud={cloud} navigate={navigate} commit={commit}
            inform={inform} move={ids => setOverlay({ kind: 'move', ids })}
            history={id => setOverlay({ kind: 'history', pageId: id })} trash={trashPages} />
        </Suspense> : page ? <div className={`work-area ${dataPage ? 'data-workspace' : page.fullWidth ? 'wide-doc' : ''}`}>
          <article className="document" data-page-font={documentFont(page.font)} data-page-text-size={dataPage ? undefined : pageTextSize(page)}
            key={`${selectedTab.id}:${page.id}:${editorReset}`}>
            {!dataPage && <header className={`document-header ${page.cover ? 'covered' : ''}`}>
              {page.cover && <DocumentCover page={page} workspace={workspace} save={async file => {
                const coverAsset = await addAttachment(file)
                await patchPage(page.id, current => {
                  if (current.coverUrl !== page.coverUrl || current.coverAsset || !current.cover) throw new Error()
                  return { ...current, coverAsset }
                })
              }} />}
              <div className="document-heading">
                <button type="button" className={`document-icon ${page.cover ? 'cover-icon' : ''}`} title={t('更改页面图标')}
                  onClick={() => setOverlay({ kind: 'page-icon', pageId: page.id })}><PageGlyph icon={page.icon} size={26} /></button>
                <DocumentTitle page={page} change={title => { void patchPage(page.id, value => ({ ...value, title })) }} />
              </div>
            </header>}
            {page.syncConflict && <p className="document-conflict-label">{t('同步冲突副本')}</p>}
            {row && parent?.database && <div className="record-properties" aria-label={t('记录属性')}>
              {parent.database.fields.map(field => <label key={field.id}><span>{field.name}</span><CellEditor field={field} value={row.values[field.id]}
                change={value => updateRecord(parent.id, page.id, field.id, value)} /></label>)}
            </div>}
            {page.database ? <DatabaseView standalone database={page.database} pages={available} {...databaseActions(page.id)} />
              : <Editor pageId={page.id} taskPages={visible} openTask={id => navigate(TASKS_ID, undefined, { pageId: TASKS_ID, taskId: taskId(page.id, id) })} blocks={blocks} sections={sections} folded={folded} toggleFold={id => changeFolds(previous => toggleHeading(previous, id))} reveal={revealBlock}
                requestFiles={catalog.spaces.length>1 ? ()=>requestFiles(true) : undefined} pages={linked.pages} spaceNames={linked.names} spaceName={space.name} assets={linked.assets} history={blockHistory} sheet={page.sheet} autoFocusBody={!page.title.trim()} update={(blocks, occurrence, undo) => {
                session.editHistory.set(page.id, blockHistory)
                void commit(latest => {
                  let assets = latest.assets
                  if (linked.peers?.length) for (const id of blockAssetIds(blocks)) {
                    if (!assets[id] && linked.assets[id]) assets = { ...assets, [id]: linked.assets[id] }
                  }
                  const result = { ...latest, assets, pages: latest.pages.map(p => p.id === page.id
                    ? revisePage(p, keepPreviousPageVersion(p, { ...p, blocks })) : p) }
                  return occurrence ? recordOccurrence(result, occurrence, undo) : result
                })
              }}
                openPage={navigate} addAttachment={addAttachment}
                renderDatabase={(item, patch) => {
                  const source = available.find(candidate => candidate.id === item.target && candidate.database)
                  return <DatabaseBlock source={source} pages={available} select={id => patch({ target: id, databaseView: undefined })}
                    create={async title => {
                      const next = createTypedPage(page.id, title, 'database')
                      await appendPage(next)
                      return next.id
                    }} view={source ? {
                      ...databaseActions(source.id, true), settings: item.databaseView,
                      updateSettings: settings => patch({ databaseView: { view: 'table', ...item.databaseView, ...settings } }),
                    } : undefined} />
                }}
                readPageBlocks={() => {
                  const latest = session.snapshot().workspace.pages.find(item => item.id === page.id && !item.deleted)
                  return latest && (latest.blocks === session.editHistory.get(page.id)?.current ? latest.blocks : editableBlocks(latest.blocks))
                }}
                report={message => inform(message, true)} />}
            {childLinks.length > 0 && (dataPage
              ? <details className="child-pages data-child-pages"><summary>{t('子页面')} <span>{childLinks.length}</span></summary>{childLinks}</details>
              : <section className="child-pages"><h2>{t('子页面')}</h2>{childLinks}</section>)}
          </article>
        </div> : active ? <div className="unavailable-page">
          <h2>{t('当前空间中没有此页面')}</h2>
          <p>{t('页面可能已移到其他项目空间，或已移入回收站。')}</p>
          <div>
            <button className="soft-button" onClick={() => navigate(active)}>{t('在其他空间查找')}</button>
            <button className="soft-button" onClick={() => setOverlay({ kind: 'trash' })}>{t('打开回收站')}</button>
          </div>
        </div> : <div className="startup"><button className="primary" onClick={() => setOverlay({ kind: 'new', parentId: null })}>{t('新建页面')}</button></div>}
      </div>
    </main>
    {overlay?.kind === 'search' && <WorkspaceSearch key={overlay.scope} initialScope={overlay.scope} page={tasksOpen ? undefined : page}
      workspace={workspace} space={space} spaces={catalog.spaces} loadSpace={loadSpace} close={close}
      replace={page && !dataPage ? { blocks, commit(next) {
        if (session.snapshot().workspace.pages.find(item => item.id === page.id)?.blocks !== page.blocks) return
        recordBlocks(blockHistory, { blocks }, next)
        session.editHistory.set(page.id, blockHistory)
        void patchPage(page.id, value => ({ ...value, blocks: next }))
      } } : undefined}
      open={async (targetSpace, jump, gesture) => {
        if (targetSpace === spaceId) {
          if (!pageById.has(jump.pageId)) throw new Error(t('无法打开页面'))
          navigate(jump.pageId, gesture, jump)
        } else {
          const newTab = !!(gesture?.metaKey || (gesture?.ctrlKey && !/mac/i.test(navigator.platform)))
          const foreground = !newTab || !!gesture?.shiftKey
          const name = await followPage(jump.pageId, newTab, foreground, targetSpace, jump)
          if (!name) throw new Error(t('无法打开页面'))
          if (!foreground) inform(t('已在「{0}」打开新标签', name))
        }
      }} />}
    {overlay?.kind === 'new' && <CreatePanel parentId={overlay.parentId} close={close} create={create} />}
    {overlay?.kind === 'space-editor' && <SpaceEditor space={overlay.space} close={close} busy={switching}
      save={details => overlay.space ? editSpace(overlay.space.id, details) : createSpace(details)} />}
    {overlay?.kind === 'delete-space' && <DeleteSpacePanel space={overlay.space} close={close} busy={switching}
      remove={() => deleteSpace(overlay.space.id, overlay.space.name)} />}
    {iconPage && <IconPicker title={iconPage.sheet || iconPage.database ? t('更改页面图标') : t('图标与封面')}
      close={close} selected={iconPage.icon}
      cover={iconPage.sheet || iconPage.database ? undefined : {
        preview: iconPage.cover && <DocumentCover page={iconPage} workspace={workspace} />,
        toggle: () => patchPage(iconPage.id, value => ({ ...value, cover: !value.cover })),
        upload: async file => {
          const coverAsset = await addAttachment(file)
          await patchPage(iconPage.id, value => ({ ...value, cover: true, coverAsset, coverUrl: undefined }))
        },
      }}
      choose={icon => patchPage(iconPage.id, value => ({ ...value, icon }))} />}
    {overlay?.kind === 'export' && page && <Suspense fallback={null}>
      <ExportPanel page={page} format={overlay.format} waiting={catalog.spaces.length > 1 && !linked.peers} close={close}
        workspace={{ ...workspace, pages:linked.pages, assets:linked.assets }} done={() => { close(); inform(t('页面已导出')) }} />
    </Suspense>}
    {(overlay?.kind === 'archive' || settingsChild === 'archive') && <ArchivePanel close={closeChild} apply={applyImport} exportBackup={makeBackup}
      workspace={workspace} repair={async (expected, preview, files) => {
        for (const id of Object.keys(preview.workspace.assets)) {
          if (expected.assets[id]) continue
          const bytes = files.get(id)
          if (!bytes) throw new Error(t('无法应用导入'))
          await writeAsset(id, bytes)
        }
        await commit(latest => {
          if (latest !== expected) throw new Error(t('资料库已变化，请重新预览'))
          return preview.workspace
        })
        for (const id of preview.changed) session.editHistory.delete(id)
        resetEditor()
      }} />}
    {overlay?.kind === 'history' && (() => {
      const item = pageById.get(overlay.pageId)
      return item && <PageHistory page={item} workspace={workspace} close={close}
        save={() => checkpointPage(item.id)} restore={version => restorePageVersion(item.id, version)} />
    })()}
    {print && <PagePrint key={print.id} document={print} finish={() => setPrint(undefined)} failed={() => {
      setPrint(undefined)
      inform(t('无法导出页面，请重试'), true)
    }} />}
    {overlay?.kind === 'trash' && <TrashPanel pages={workspace.pages.filter(item => item.deleted && item.id !== workspace.homeId)}
      close={close} purge={purgeTrash} restore={async (id, decision) => {
        if (workspace.pages.find(p => p.id === id)?.fileKind) {
          await recordFiles(commit, latest => restoreTrashedPage(latest, id, decision))
        } else await commit(latest => restoreTrashedPage(latest, id, decision))
        inform(t('已恢复页面'))
      }} />}
    {overlay?.kind === 'move' && (() => {
      const { ids } = overlay
      const moving = selectionRoots(available, ids)
      if (!moving.length) return null
      return <PageMovePanel moving={moving} count={ids.length} spaces={hosted ? [space] : catalog.spaces} current={spaceId} workspace={workspace} load={loadSpace} close={close}
        move={async (target, parentId) => {
          if (target === spaceId) {
            if (moving[0].fileKind) await recordFiles(commit, latest => placeFiles(latest, ids, parentId))
            else await commit(latest => placePage(latest, moving[0].id, { parentId }))
            inform(moving[0].fileKind ? t('已移动 {0} 项', ids.length) : t('已移动页面'))
            return
          }
          const viewing = active && ancestry(active, workspace.pages).find(candidate => ids.includes(candidate.id))
          await moveToSpace(ids, parentId, target)
          if (moving[0].fileKind) {
            const remaining = new Set(session.snapshot().workspace.pages.map(p => p.id))
            forgetFiles(commit, new Set(workspace.pages.filter(p => p.fileKind && !remaining.has(p.id)).map(p => p.id)))
          }
          if (viewing) navigate(viewing.parentId ?? (viewing.fileKind ? FILES_ID : workspace.homeId))
          inform(t('已移动到「{0}」', catalog.spaces.find(candidate => candidate.id === target)?.name ?? '目标空间'))
        }} />
    })()}
    {overlay?.kind === 'extensions' && extensions && <ExtensionsPanel cloud={cloud} openSync={() => setOverlay({kind:'sync-manager', extension:true})} initial={overlay.selected} preferences={extensions} change={setExtensions} close={close}
      insert={page && !dataPage ? async (item, bytes) => {
        const image = item.kind === 'image'
        const code = item.kind === 'code'
        const entry: Block = { id: key(), kind: image ? 'image' : code ? 'code' : 'text', text: image ? '' : new TextDecoder().decode(bytes) }
        if (image) entry.asset = await addAttachment(new File([bytes], 'clipboard.png', { type: 'image/png' }))
        if (code) entry.extra = item.format === 'Shell' ? 'bash' : item.format.toLowerCase()
        // 写入附件期间页面可能已变化，不能用旧的块列表覆盖最新正文。
        if (session.snapshot().workspace.pages.find(value => value.id === page.id)?.blocks !== page.blocks) throw new Error()
        const next = blocks.length === 1 && blocks[0].kind === 'text' && !blocks[0].text ? [entry] : [...blocks, entry]
        recordBlocks(blockHistory, { blocks }, next)
        session.editHistory.set(page.id, blockHistory)
        await patchPage(page.id, value => ({ ...value, blocks: next }))
        close()
        requestAnimationFrame(() => document.getElementById('block-' + entry.id)?.scrollIntoView({ block: 'center' }))
      } : undefined} />}
    {isDesktop && storage && <Backups key={storage.dataDirectory} onFailure={() => inform('本地备份失败，请在「存储和备份」中检查', true)} visible={settingsChild === 'backups'} close={closeChild}
      dataDirectory={storage.dataDirectory} cloud={cloud} catalog={catalog} getSession={getSession} restoreSpace={restoreSpace}
      replace={async (snapshot, previous) => {
        const reservation = session.reserve()
        try {
          await session.flush()
          if (previous !== session.snapshot().workspace) throw new Error(t('本机页面在同步期间发生了变化，请重试'))
          await saveWorkspace(spaceId,snapshot,previous)
          reservation.install(snapshot)
          session.editHistory.clear()
          session.searchJumps.clear()
        } finally { reservation.release() }
        resetEditor()
        navigate(snapshot.homeId)
      }} />}
    {(overlay?.kind === 'sync-manager' || settingsChild === 'sync-manager') && <SyncManager extension={overlay?.kind === 'sync-manager' && overlay.extension} cloud={cloud} space={space} workspace={workspace} active={page?.id}
      close={closeChild} configure={()=>setOverlay({ kind:'settings',section:'sync' })} open={id=>{
        close()
        const record = workspace.pages.find(p=>p.id===id)
        if (record?.taskRecord) {
          navigate(TASKS_ID, undefined, { pageId: TASKS_ID, taskId: record.blocks[0] && taskId(id,record.blocks[0].id) })
        } else navigate(id)
      }} />}
    {overlay?.kind === 'settings' && <SettingsPanel manageSync={() => setOverlay({ ...overlay, child: 'sync-manager' })} showBackups={isDesktop && storage ? () => setOverlay({ ...overlay, child: 'backups' }) : undefined} section={overlay.section} select={section => setOverlay({ kind: 'settings', section })}
      display={display} changeDisplay={changeDisplay} close={close}
      cloud={cloud} storage={storage} moveStorage={moveStorage} checkForUpdates={checkForUpdates} showArchive={() => setOverlay({ ...overlay, child: 'archive' })} />}
    {notice && <div key={notice.id} className={`toast ${notice.error ? 'toast-error' : ''}`} role="status">
      {!notice.error && <CircleCheck size={17} />}<span>{t(notice.message)}</span><button className="icon-button" title={t('关闭通知')} onClick={() => setNotice(undefined)}><X size={15} /></button>
    </div>}
  </div>
}

function App() {
  const t = useTranslation()
  const [opened, setOpened] = useState<OpenProject>()
  const [loadError, setLoadError] = useState('')
  const [candidate, setCandidate] = useState<LibraryCandidate>()
  const [decision, setDecision] = useState<LibraryDecision>()
  const [authorizing, setAuthorizing] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [closeError, setCloseError] = useState(false)
  const [desktopReady, setDesktopReady] = useState(!isMacDesktop)
  const [settingsRequested, setSettingsRequested] = useState(false)
  const onSettingsOpened = useCallback(() => setSettingsRequested(false), [])
  const [display, setDisplay] = useState(loadPreferences)
  const [storage, setStorage] = useState<NativeStorageSettings>()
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

  const settle = useCallback(async () => {
    await flushDrafts()
    await relocation.current?.catch(() => undefined)
    await Promise.all(loadingSessions.current.values())
    await Promise.all([...sessions.current.values()].map(session => session.settle()))
  }, [])

  useEffect(() => watchWorkspaceLifecycle({
    hasUnsavedChanges: () => [...sessions.current.values()].some(session => session.snapshot().saveStatus !== 'saved'),
    flush: () => Promise.all([...sessions.current.values()].map(session => session.flush())).then(() => undefined),
    settle,
    onCloseError: setCloseError,
    onSettings: () => setSettingsRequested(true),
    onReady: () => setDesktopReady(true),
    onMenuError: () => setLoadError(t('无法连接 Motion 菜单栏，请重试')),
  }), [settle])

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
    hasUnsavedChanges: () => [...sessions.current.values()].some(session => session.snapshot().saveStatus !== 'saved'),
    catalog: loadSpaces,
    async load(id) {
      const session = await getSession(id)
      await session.flush()
      return session.snapshot().workspace
    },
    async rememberDeletion(identity, deletion) {
      await saveSpaceDeletion(identity, deletion)
    },
    async remove(space, workspace, deletion, replacement) {
      const session = await getSession(space.id)
      const reservation = session.reserve()
      try {
        await session.flush()
        if (session.snapshot().workspace !== workspace) throw new Error(t('本机页面在同步期间发生了变化，请重试'))
        if (space.id === defaultSpaceId) {
          // 另一台设备可能将相同同步身份列为自定义空间后删除；本机默认入口保留，换用新身份。
          const empty = replacement ?? createEmptyWorkspace()
          await saveWorkspace(space.id, empty, workspace)
          reservation.install(empty, true)
          const catalog = await saveSyncedSpace({ ...space, syncId: key() }, space)
          setOpened(current => current && { ...current, catalog: { ...catalog, activeId: current.session.spaceId } })
          return
        }
        const catalog = await deleteProjectSpace(space.id, workspace, space.name, deletion)
        reservation.remove()
        sessions.current.delete(space.id)
        const fallback = await getSession(defaultSpaceId)
        setOpened(current => current && (current.session.spaceId === space.id
          ? { catalog, session: fallback }
          : { ...current, catalog: { ...catalog, activeId: current.session.spaceId } }))
      } finally { reservation.release() }
    },
    async apply(space, workspace, expected) {
      if (expected) {
        const session = await getSession(space.id)
        await installSyncedWorkspace(session, workspace, expected.workspace)
      } else {
        if ((await loadSpaces()).spaces.some(item => item.id === space.id)) throw new Error(t('该空间已在本机创建，请重试'))
        await saveWorkspace(space.id, workspace)
      }
      const catalog = await saveSyncedSpace(space, expected?.space)
      setOpened(current => current && { ...current, catalog: { ...current.catalog, spaces: catalog.spaces } })
    },
  }), [getSession])
  const cloud = useCloudSync(repository, !!opened, localVersion)
  const readyForWeb = !!opened
  useEffect(() => {
    if (supportsWebHost && readyForWeb) void invoke('web_reply')
  }, [readyForWeb, opened?.catalog.spaces])
  useEffect(() => {
    if (!readyForWeb) return
    if (supportsWebHost) return connectHost(getSession, () => changing.current)
    if (hosted) return watch(sessions.current, catalog => {
      if (activeSpace.current && !catalog.spaces.some(space => space.id === activeSpace.current)) {
        signOut()
        return
      }
      setOpened(current => !current || JSON.stringify(current.catalog.spaces) === JSON.stringify(catalog.spaces)
        ? current : { ...current, catalog: { ...catalog, activeId: current.session.spaceId } })
    })
  }, [readyForWeb, getSession])
  const softwareUpdate = useSoftwareUpdate(!!opened, async install => {
    if (changing.current) throw new Error(t('正在更新项目空间，请稍后重试'))
    changing.current = true
    try {
      await cloud.changeLocalSpaces(async () => {
        await settle()
        await install()
      })
    } finally { changing.current = false }
  })

  useEffect(() => {
    if (!desktopReady) return
    let live = true
    async function start() {
      if (isNative) {
        const settings = await loadNativeStorage(loadPreferences().theme, getLanguagePreference(), decision)
        if (!live) return
        setDisplay({ theme: settings.theme })
        applyTheme(settings.theme)
        if (settings.language) {
          try {
            if (settings.language !== getLanguagePreference()) setLocale(settings.language)
            savePreferences({ theme: settings.theme })
          } catch { /* WebView 偏好缓存不可写时，仍允许打开本机资料库。 */ }
        }
        // 确认库和授权之前不读取空间、创建示例或启动同步。
        if ('candidate' in settings) {
          setCandidate(settings.candidate)
          return
        }
        setCandidate(undefined)
        setStorage(settings)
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
      .finally(() => { if (live) setAuthorizing(false) })
    return () => { live = false }
  }, [desktopReady, getSession, decision])

  const activate = useCallback(async (space: ProjectSpace, create = false, entry?: TabAction, initial?: Workspace) => {
    if (!opened || changing.current || space.id === opened.catalog.activeId) return false
    changing.current = true
    setSwitching(true)
    try {
      await opened.session.flush()
      let session = sessions.current.get(space.id)
      if (create) {
        const workspace = initial ?? createEmptyWorkspace()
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

  if (!opened && candidate) return <LibraryChoice candidate={candidate} busy={authorizing} error={loadError} decide={next => {
    setLoadError('')
    setAuthorizing(true)
    setDecision(next)
  }} />

  if (!opened) return <div className="startup">
    <img src={`${import.meta.env.BASE_URL}motion.svg`} alt="" />
    <strong>{loadError ? t('无法打开资料库') : t('正在打开资料库…')}</strong>
    {loadError && <><p>{t(loadError)}</p><button className="soft-button" disabled={authorizing} onClick={() => window.location.reload()}>{t('重试')}</button>
      {isMacAppStore && <button type="button" className="soft-button" disabled={authorizing} onClick={async () => {
        setAuthorizing(true)
        try { if (await reauthorizeStoreDirectory()) window.location.reload() }
        catch (error) { setLoadError(error instanceof Error ? error.message : String(error)) }
        finally { setAuthorizing(false) }
      }}>{t('重新授权资料目录')}</button>}
    </>}
  </div>

  return <><WorkspaceView key={opened.catalog.activeId} {...opened} switching={switching} cloud={cloud} checkForUpdates={softwareUpdate.check}
    restoreSpace={async (name,initial) => {
      if (!await activate({ id:key(),name },true,undefined,initial)) throw new Error('无法恢复')
    }}
    settingsRequested={settingsRequested} onSettingsOpened={onSettingsOpened}
    getSession={getSession} loadSpace={loadSpace} display={display} storage={storage}
    persistDisplay={async value => {
      if (isNative) {
        await saveNativeTheme(value.theme)
        try { savePreferences(value) } catch { /* WebView 存储仅缓存启动主题，资料库仍由持久化层管理。 */ }
      } else savePreferences(value)
      setDisplay(value)
    }}
    moveStorage={async directory => {
      if (changing.current) throw new Error(t('正在更新项目空间，请稍后重试'))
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
    moveToSpace={async (ids, parentId, targetSpaceId) => {
      if (changing.current || !opened.catalog.spaces.some(space => space.id === targetSpaceId && space.id !== opened.catalog.activeId)) {
        throw new Error(t('目标空间不可用，请重试'))
      }
      changing.current = true
      try {
        await cloud.changeLocalSpaces(async () => {
          const target = await getSession(targetSpaceId)
          await moveBetweenProjects(opened.session, target, ids, parentId)
        })
      } finally { changing.current = false }
    }}
    followPage={async (id, newTab, foreground, targetSpace, jump) => {
      for (const space of opened.catalog.spaces) {
        if (space.id === opened.catalog.activeId || (targetSpace && targetSpace !== space.id)) continue
        const target = await getSession(space.id).catch(() => undefined)
        if (!target) continue
        const pages = target.snapshot().workspace.pages
        if (id === TASKS_ID && jump?.taskId) {
          if (!accessiblePages(pages, true).some(p => pageTasks(p).some(task => task.id === jump.taskId))) continue
        } else if (!accessiblePages(pages).some(page => page.id === id)) continue
        if (changing.current || activeSpace.current !== opened.catalog.activeId) throw new Error(t('正在切换项目空间'))
        const tab = newTab ? makeTab(id) : undefined
        if (jump) {
          target.tabs ??= initialTabs(tab ? null : id)
          target.searchJumps.set(tab?.id ?? activeTab(target.tabs).id, jump)
        }
        if (!foreground) {
          target.tabs = updateTabs(target.tabs ?? initialTabs(null), { type: 'open', tab: tab ?? makeTab(id), foreground: false })
        } else {
          const entry: TabAction = tab ? { type: 'open', tab, foreground: true } : { type: 'follow', pageId: id }
          if (!await activate(space, false, entry)) throw new Error(t('正在切换项目空间'))
        }
        return space.name
      }
    }}
    selectSpace={async id => {
      const space = opened.catalog.spaces.find(candidate => candidate.id === id)
      if (space) await activate(space)
    }}
    createSpace={async details => {
      if (!await activate({ id: key(), ...details }, true)) throw new Error(t('正在更新项目空间，请稍后重试'))
    }}
    deleteSpace={async (id, name) => {
      if (id === defaultSpaceId) throw new Error(t('默认空间无法删除'))
      if (changing.current) throw new Error(t('正在更新项目空间，请稍后重试'))
      changing.current = true
      setSwitching(true)
      try {
        await cloud.changeLocalSpaces(async () => {
          const fallback = await getSession(defaultSpaceId)
          const target = await getSession(id)
          const reservation = target.reserve()
          try {
            await target.flush()
            const catalog = await deleteProjectSpace(id, target.snapshot().workspace, name)
            reservation.remove()
            sessions.current.delete(id)
            const session = catalog.spaces.some(space => space.id === opened.session.spaceId) ? opened.session : fallback
            setOpened({ catalog: { ...catalog, activeId: session.spaceId }, session })
            markLocalChange()
          } finally { reservation.release() }
        })
      } finally { changing.current = false; setSwitching(false) }
    }}
    editSpace={async (id, details) => {
      if (changing.current) throw new Error(t('正在更新项目空间，请稍后重试'))
      changing.current = true
      try {
        await cloud.changeLocalSpaces(async () => {
          const { spaces } = await saveSpaceDetails(id, details)
          setOpened(current => current && { ...current, catalog: { ...current.catalog, spaces } })
          markLocalChange()
        })
      } finally { changing.current = false }
    }} />
    {softwareUpdate.panel}
    {closeError && <div className="toast toast-error" role="alert">
      <span>{t('有修改还没保存。请重试保存后再关闭。')}</span>
      <button type="button" className="icon-button" aria-label={t('关闭通知')} onClick={() => setCloseError(false)}><X size={15} /></button>
    </div>}
  </>
}

export default App
