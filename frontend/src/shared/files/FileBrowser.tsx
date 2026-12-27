import type { CloudSync } from '../sync/useCloudSync'
import { storageSyncScope } from '../sync/objectStorage'
import { downloadMode, pendingFile } from '../sync/file-transfer'
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ClipboardPaste, Copy, CopyPlus, Undo2, Redo2, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, ExternalLink, File, FileCode, FileImage, FileText, Film, Folder, FileSpreadsheet, FileArchive, CloudDownload, FolderPlus, Grid2X2, History, List, Maximize2, MoveRight, Paperclip, Pencil, Plus, Search, Star, Trash2, Upload, X } from 'lucide-react'
import { useTranslation } from '../i18n'
import { ContextMenu, type MenuAnchor } from '../ui/ContextMenu'
import { Modal } from '../ui/primitives'
import { isDesktop } from '../../platform/runtime'
import { titleOf, type Page, type Workspace } from '../data/model'
import type { ProjectSession } from '../workspace/spaces/spaces'
import type { OpenPage } from '../workspace/navigation/tabs'
import { placeFiles } from '../workspace/navigation/page-tree'
import { useFileSelection } from './useFileSelection'
import { changeFile, duplicateFiles, favoriteFiles, filename, insertFiles, sources, type Entry } from './catalog'
import { FILES_ID, fileSize } from './parts'
import { storeFile } from './storage'
import PreviewModal, { FilePreview, outputFile, previewMime } from './FilePreview'
import { captureDrop, importDrop } from './drop'
import { fileOperations, recordFiles, undoFiles } from './operations'
import type { EditorCommands } from './useFileEditor'
import { Thumbnail } from './Thumbnail'
import './files.css'

export type FileCommands = EditorCommands & { createFolder: () => void; upload: (folder: boolean) => Promise<void> }
type Props = {
  ref?: Ref<FileCommands>
  onDirty?: (dirty: boolean) => void
  cloud: CloudSync; active: Page; workspace: Workspace; pages: Page[]; navigate: OpenPage; commit: ProjectSession['commit']
  inform: (message: string, error?: boolean) => void
  move: (ids: string[]) => void; history: (id: string) => void; trash: (ids: string[]) => void
}
type Item = { id: string; title: string; page?: Page; hash?: string; date: string }

function glyph(item: Item) {
  if (item.page?.fileKind === 'folder') return Folder
  if (/\.(png|webp|gif|jpe?g|bmp|heic|avif)$/i.test(item.title)) return FileImage
  if (/\.(mp[34]|mov|ogg|m4a|wav|webm)$/i.test(item.title)) return Film
  if (/\.(ts|js|json|rs|go|py|scala|java|sql)$/i.test(item.title)) return FileCode
  if (/\.(csv|tsv|xlsx?)$/i.test(item.title)) return FileSpreadsheet
  if (/\.(zip|tar|gz|rar|7z)$/i.test(item.title)) return FileArchive
  if (/\.(md|txt|docx?|pdf)$/i.test(item.title)) return FileText
  return File
}

export default function FileBrowser({ ref, onDirty, active, cloud, workspace, pages, navigate, commit, move, history, trash, inform }: Props) {
  const t = useTranslation()
  const parent = active.fileKind === 'folder' ? active.id : active.parentId
  const scope = cloud?.config && isDesktop ? storageSyncScope(cloud.config) : ''
  const [, refresh] = useState(0)
  const mode = scope && localStorage.getItem(downloadMode(scope)) === 'on-demand'
  const [view, setView] = useState<'files' | 'favorites' | 'attachments'>('files')
  const [grid, setGrid] = useState(false)
  const [full, setFull] = useState(false)
  const [sort, setSort] = useState<'name' | 'date' | 'size'>('name')
  const [query, search] = useState('')
  const [busy, setBusy] = useState('')
  const [limit, setLimit] = useState(120)
  const [menu, setMenu] = useState<MenuAnchor & { id?: string }>()
  const [action, setAction] = useState<{ kind: 'create' } | { kind: 'rename'; id: string } | { kind: 'trash'; ids: string[] }>()
  const actionId = action?.kind === 'rename' ? action.id : action?.kind === 'trash' ? action.ids[0] : undefined
  const actionPage = actionId ? pages.find(p => p.id === actionId) : undefined
  const nameField = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [drag, setDrag] = useState(false)
  const files = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const counts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of pages) if (p.fileKind && p.parentId) counts.set(p.parentId, (counts.get(p.parentId) ?? 0) + 1)
    return counts
  }, [pages])
  const index = useMemo(() => sources(pages), [pages])
  const items = useMemo(() => {
    const q = query.trim().toLowerCase()
    const results: Item[] = []
    if (view === 'attachments') {
      for (const [hash, refs] of index.attachments) {
        const asset = workspace.assets[hash]
        if (asset && (asset.name.toLowerCase().includes(q) || refs.some(r => r.page.title.toLowerCase().includes(q)))) {
          results.push({ hash, id: hash, title: asset.name, date: refs[0].page.updatedAt })
        }
      }
    } else {
      for (const page of pages) {
        if (!page.fileKind || (view === 'favorites' ? !page.favorite : !q && page.parentId !== parent) || !page.title.toLowerCase().includes(q)) continue
        results.push({ page, id: page.id, title: page.title, hash: page.blocks[0]?.asset, date: page.updatedAt })
      }
    }
    const size = (item: Item) => item.hash ? workspace.assets[item.hash]?.size ?? 0 : 0
    return results.sort((a, b) => Number(!!a.hash) - Number(!!b.hash) ||
      (sort === 'date' ? b.date.localeCompare(a.date) : sort === 'size' ? size(b) - size(a) : 0) ||
      a.title.localeCompare(b.title, undefined, { numeric: true }))
  }, [index, pages, parent, query, sort, view, workspace.assets])
  const { rows, cursor: selected, ids, select: choose, selectAll } = useFileSelection(items, active.fileKind === 'file' ? active.id : '')
  const editor = useRef<EditorCommands>(null)
  const operations = fileOperations(commit)
  const list = useRef<HTMLDivElement>(null)
  function leave(next: () => void) {
    if (editor.current) editor.current.leave(next)
    else next()
  }
  function select(id: string, keys?: Parameters<typeof choose>[1]) {
    if (id === selected && !keys?.metaKey && !keys?.ctrlKey && !keys?.shiftKey) choose(id)
    else leave(() => choose(id, keys))
  }
  const multiple = rows.length > 1
  const item = multiple ? undefined : rows[0]
  const selection = rows.map(row => row.id)
  const allFavorite = rows.every(row => row.page?.favorite)
  const page = item?.page
  const asset = item?.hash && workspace.assets[item.hash]
  const refs = multiple ? [] : [...(index.links.get(selected) ?? []), ...(index.attachments.get(item?.hash ?? '') ?? [])]
  const preview = item?.hash && asset ? { id: item.hash, asset, name: item.title } : undefined
  const error = (e: unknown) => inform(t(e instanceof Error ? e.message : String(e)), true)
  async function run(task: () => Promise<void>) {
    try { await task() } catch (e) { error(e) }
  }
  function reset() {
    search('')
    setView('files')
    setLimit(120)
  }
  async function add(entries: Entry[], destination = parent) {
    if (!entries.length) return
    let id = ''
    await commit(latest => {
      const next = insertFiles(latest, destination, entries)
      id = next.pages[latest.pages.length].id
      return next
    })
    if (destination === parent) leave(() => { reset(); choose(id) })
    inform(t('已添加 {0} 个项目', entries.length))
  }
  async function upload(dir: boolean, local?: ReturnType<typeof captureDrop>, destination = parent) {
    if (busy) return
    if (!local && !isDesktop) { (dir ? folder : files).current?.click(); return }
    setBusy(t('正在导入…'))
    try {
      if (!local) return await add(await invoke<Entry[]>('pick_space_files', { folder: dir }))
      await add(await importDrop(local, setBusy), destination)
    } catch (e) { error(e) } finally { setBusy('') }
  }
  function open(target: Item) {
    if (target.page) navigate(target.id, { newTab: target.page.fileKind === 'file', foreground: true })
    else showPreview(target)
  }
  function showPreview(target: Item) {
    leave(() => { choose(target.id); setFull(true) })
  }
  function createFolder() {
    setName('')
    setAction({ kind: 'create' })
  }
  useImperativeHandle(ref, () => ({ createFolder, upload, leave, save: () => editor.current?.save() }))

  function copy(targets: string[]) {
    operations.clipboard = targets
  }
  function duplicate(targets: string[], destination?: string | null) {
    leave(() => void run(async () => {
      let id = ''
      await commit(w => {
        const next = duplicateFiles(w, targets, destination)
        id = next.pages[w.pages.length].id
        return next
      })
      if (destination !== undefined) reset()
      choose(id)
      list.current?.focus()
    }))
  }
  function undo(redo = false) {
    leave(() => void run(() => undoFiles(commit, redo)))
  }
  function remove(targets: string[]) {
    leave(() => setAction({ kind: 'trash', ids: targets }))
  }
  // 从 Finder 切回窗口或换到新目录时焦点可能在 body，保留列表快捷键。
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || document.querySelector('dialog[open], [role=menu]')) return
      if (event.target !== document.body && !list.current?.contains(event.target as Node)) return
      const mod = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      if (mod && key === 'z') undo(event.shiftKey)
      else if (mod && key === 'y') undo(true)
      else if (view === 'attachments') return
      else if (mod && key === 'v' && operations.clipboard.length) duplicate(operations.clipboard, parent)
      else if (!selection.length) return
      else if (mod && key === 'c') copy(selection)
      else if (mod && key === 'd') duplicate(selection)
      else if (key === 'delete' || (mod && key === 'backspace')) remove(selection)
      else if (page && (key === 'f2' || key === 'enter' && !mod)) rename(page)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  })

  function rename(target: Page) {
    setName(target.title)
    leave(() => setAction({ kind: 'rename', id: target.id }))
  }
  function favorite(targets: string[], value: boolean) {
    const update = () => void run(() => commit(w => favoriteFiles(w, targets, value)))
    if (view === 'favorites' && !value && targets.includes(selected)) leave(update)
    else update()
  }
  function addAttachment(target: Item) {
    const id = target.hash
    if (id && workspace.assets[id]) void run(() => add([{ path: [target.title], id, ...workspace.assets[id] }]))
  }
  function saveAs(target: Item) {
    const id = target.hash
    if (!id) return
    const asset = workspace.assets[id]
    void run(async () => {
      if (scope && asset.parts) {
        await (await import('./offline')).ensureOffline(id, asset)
        refresh(v => v + 1)
      }
      await outputFile(id, asset, target.title)
    })
  }
  // 右键目标独立于当前预览，避免切换编辑中的文件或触发按需下载。
  const target = menu?.id ? items.find(row => row.id === menu.id) : undefined
  const targetPage = target?.page
  const batch = multiple && !!targetPage && ids.has(targetPage.id)
  function command(label: string, Icon: typeof Folder, perform: () => void, options?: { disabled?: boolean; danger?: boolean }) {
    return <button type="button" role="menuitem" disabled={options?.disabled} className={options?.danger ? 'danger' : undefined}
      onClick={() => {
        setMenu(undefined)
        menu?.origin.focus({ preventScroll: true })
        perform()
      }}><Icon size={15} />{label}</button>
  }
  function stepFile(offset: number) {
    const files = items.filter(i => i.hash)
    const index = files.findIndex(i => i.id === selected)
    if (!files.length || index < 0) return
    select(files[(index + offset + files.length) % files.length].id)
  }
  function pick(offset: number, shiftKey: boolean) {
    const pos = Math.min(items.length - 1, Math.max(0, items.findIndex(i => i.id === selected) + offset))
    if (!items[pos]) return
    if (pos >= limit) setLimit(pos + 120)
    select(items[pos].id, { shiftKey: shiftKey && view !== 'attachments' })
    requestAnimationFrame(() => document.getElementById('sf-' + items[pos].id)?.scrollIntoView({ block: 'nearest' }))
  }
  return <section className="space-files" data-drag={drag || undefined}
    onDragOver={e => { e.preventDefault(); if (e.dataTransfer.types.includes('Files')) setDrag(true) }}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false) }}
    onDrop={e => {
      e.preventDefault()
      setDrag(false)
      const roots = captureDrop(e.dataTransfer)
      if (!roots.length) return
      const row = (e.target as Element).closest<HTMLElement>('.sf-row')
      const target = items.find(i => i.id === row?.dataset.fileId)?.page
      void upload(false, roots, target?.fileKind === 'folder' ? target.id : parent)
    }}>
    <header className="sf-bar">
      <div className="sf-import">
        {active.id !== FILES_ID && <button title={t('上一级')} onClick={() => navigate(active.parentId ?? FILES_ID)}><ArrowUp size={16} /></button>}
        <button title={t('新建文件夹')} onClick={createFolder}><FolderPlus size={17} /></button>
        <button disabled={!!busy} onClick={() => upload(true)}>{t('导入文件夹')}</button>
        <button disabled={!!busy} className="primary" onClick={() => upload(false)}><Upload size={15} />{t('导入文件')}</button>
      </div>
      <div className="sf-segments">{([['files', t('全部文件')], ['favorites', t('收藏')], ['attachments', t('文档附件')]] as const).map(([id, label]) =>
        <button key={id} aria-pressed={view === id} onClick={() => leave(() => { setView(id); search(''); choose(''); setLimit(120) })}>{label}</button>)}</div>
      <label className="sf-search"><Search size={15} /><input type="search" placeholder={t('搜索文件或文件夹')} value={query} onChange={e => { const value = e.target.value; leave(() => { search(value); choose(''); setLimit(120) }) }} /></label>
      {[files, folder].map((ref, i) => <input key={i} type="file" hidden multiple ref={el => { ref.current = el; if (i) el?.setAttribute('webkitdirectory', '') }}
        onChange={e => { void upload(!!i, Array.from(e.target.files ?? [])); e.target.value = '' }} />)}
    </header>
    <div className="sf-split" data-preview={rows.length > 0}>
      <div className="sf-list" onContextMenu={event => {
        const el = event.target as Element
        const row = el.closest<HTMLElement>('.sf-row')
        if (!row && el.closest('button, select, input')) return
        event.preventDefault()
        const origin = row ?? event.currentTarget.querySelector<HTMLElement>('.sf-rows')!
        if (multiple && row?.dataset.fileId && !ids.has(row.dataset.fileId)) select(row.dataset.fileId)
        setMenu({ id: row?.dataset.fileId, x: event.clientX, y: event.clientY, origin })
      }}>
        <div className="sf-actions">
          <small role="status">{busy || t('{0} 个项目', items.length)}</small>
          <ArrowUpDown size={13} /><select aria-label={t('排序')} value={sort} onChange={e => setSort(e.target.value as typeof sort)}>
            <option value="name">{t('名称')}</option><option value="date">{t('修改时间')}</option><option value="size">{t('大小')}</option>
          </select>
          <button aria-pressed={!grid} title={t('列表视图')} onClick={() => setGrid(false)}><List size={16} /></button>
          <button aria-pressed={grid} title={t('网格视图')} onClick={() => setGrid(true)}><Grid2X2 size={15} /></button>
        </div>
        <div ref={list} className={grid ? 'sf-rows sf-grid' : 'sf-rows'} role="listbox" aria-multiselectable={view !== 'attachments'} tabIndex={0} aria-label={t('文件')} aria-activedescendant={selected ? 'sf-' + selected : undefined}
          onClick={event => { if (event.target === event.currentTarget) select('') }}
          onKeyDown={e => {
            // ↑ ↓ 切换文件，空格预览，Esc 收起详情。
            if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
              const row = document.getElementById('sf-' + selected) ?? (e.target as Element).closest<HTMLElement>('.sf-row')
              const origin = row ?? e.currentTarget
              const box = origin.getBoundingClientRect()
              setMenu({ id: row?.dataset.fileId, x: box.left + 16, y: row ? box.bottom : box.top + 12, origin })
            }
            else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && view !== 'attachments') leave(selectAll)
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') pick(e.key === 'ArrowUp' ? -1 : 1, e.shiftKey)
            else if (item && e.key === 'Enter' && (!page || e.ctrlKey || e.metaKey)) open(item)
            else if (e.key === ' ' && preview) leave(() => setFull(true))
            else if (e.key === 'Escape') select('')
            else return
            e.preventDefault()
          }}>
          {!items.length && <div className="sf-empty"><Folder size={46} strokeWidth={1.2} />
            {query || view !== 'files' ? t('暂无文件') : t('拖放文件到这里，或从本机导入')}</div>}
          {items.slice(0, limit).map(row => {
            const Icon = glyph(row)
            const deferred = scope && row.hash && localStorage.getItem(pendingFile(scope, row.hash))
            return <button className="sf-row" key={row.id} data-file-id={row.id} data-context={menu?.id === row.id || undefined} aria-haspopup="menu" id={'sf-' + row.id} role="option" aria-selected={ids.has(row.id)} draggable={!!row.page}
              onDragStart={e => e.dataTransfer.setData('application/x-motion-file', row.id)}
              onDrop={e => {
                const id = e.dataTransfer.getData('application/x-motion-file')
                if (!id || row.hash || !pages.some(p => p.id === id && p.fileKind)) return
                e.preventDefault()
                const moving = ids.has(id) ? selection : [id]
                leave(() => void run(() => recordFiles(commit, w => placeFiles(w, moving, row.id))))
              }}
              onClick={e => { list.current?.focus({ preventScroll: true }); select(row.id, row.page ? e : undefined) }}
              onDoubleClick={e => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) open(row) }}>
              <Thumbnail id={row.hash} asset={row.hash && !deferred ? workspace.assets[row.hash] : undefined} mime={previewMime(row.title)}>
                <Icon className={row.hash ? (/\.pdf$/i.test(row.title) ? 'sf-pdf' : '') : 'sf-folder'} size={grid ? 36 : 19} strokeWidth={1.65} />
              </Thumbnail>
              <span title={row.title}>{row.title}</span>
              {row.page?.favorite && <Star size={13} fill="currentColor" />}
              {deferred && <CloudDownload aria-label={t('按需下载')} size={14} />}
              {!grid && <><small>{row.hash ? fileSize(workspace.assets[row.hash]?.size ?? 0) : t('{0} 个项目', counts.get(row.id) ?? 0)}</small><time>{new Date(row.date).toLocaleDateString()}</time></>}
            </button>
          })}
          {items.length > limit && <button onClick={() => setLimit(limit + 120)}>{t('显示更多')}</button>}
        </div>
      </div>
      {multiple && <aside className="sf-detail">
        <div className="sf-actions">
          <strong>{t('已选择 {0} 项', rows.length)}</strong>
          <button title={t('关闭')} onClick={() => select('')}><X size={16} /></button>
        </div>
        <div className="sf-selection">{rows.slice(0, 5).map(row => {
          const Icon = glyph(row)
          return <div key={row.id}><Icon size={16} /><span>{row.title}</span></div>
        })}{rows.length > 5 && <small>+{rows.length - 5}</small>}</div>
        <div className="sf-actions sf-tools">
          <button title={allFavorite ? t('取消收藏') : t('收藏')} aria-pressed={allFavorite}
            onClick={() => favorite(selection, !allFavorite)}><Star size={16} /></button>
          <button onClick={() => leave(() => move(selection))}><MoveRight size={16} />{t('移动')}</button>
          <button title={t('移入回收站')} onClick={() => remove(selection)}><Trash2 size={15} /></button>
        </div>
      </aside>}
      {item && <aside className="sf-detail">
        <div className="sf-actions">
          <strong title={item.title}>{item.title}</strong>
          {preview && items.filter(i => i.hash).length > 1 && <>
            <button title={t('上一个文件')} onClick={() => stepFile(-1)}><ChevronLeft size={15} /></button>
            <button title={t('下一个文件')} onClick={() => stepFile(1)}><ChevronRight size={15} /></button>
          </>}
          {preview && <button title={t('放大预览')} onClick={() => leave(() => setFull(true))}><Maximize2 size={15} /></button>}
          <button title={t('关闭')} onClick={() => select('')}><X size={16} /></button>
        </div>
        {preview ? <FilePreview key={item.id} {...preview} downloaded={() => refresh(v => v + 1)} edit={page ? {
          fileId: page.id, ref: editor, onDirty,
          save: async (text, base, copy) => {
            const file = new window.File([text], page.title, { type: preview.asset.type })
            if (file.size > 2 * 1024 ** 2) throw new Error('可编辑文件不能超过 2 MB')
            const content = await storeFile(file)
            await commit(w => {
              if (copy) return insertFiles(w, page.parentId, [{ path: [page.title], id: content.id, ...content.asset }])
              if (base !== page.blocks[0].asset) throw new Error('文件已变化，请重新打开')
              return changeFile(w, page, {}, content)
            })
          },
        } : undefined} /> : <button className="sf-empty" onClick={() => open(item)}><Folder size={52} className="sf-folder" />{t('打开文件夹')}</button>}
        <div className="sf-actions sf-tools">
          {page ? <>
            <button title={page.favorite ? t('取消收藏') : t('收藏')} aria-pressed={page.favorite}
              onClick={() => favorite([page.id], !page.favorite)}><Star size={16} /></button>
            <button title={t('重命名')} onClick={() => rename(page)}><Pencil size={15} /></button>
            <button onClick={() => leave(() => move([page.id]))}><MoveRight size={16} />{t('移动')}</button>
            {preview && <button title={t('版本历史')} onClick={() => leave(() => history(page.id))}><History size={16} /></button>}
            <button title={t('移入回收站')} onClick={() => remove([page.id])}><Trash2 size={15} /></button>
          </> : preview && <button onClick={() => addAttachment(item)}><Plus size={15} />{t('添加到文件夹')}</button>}
        </div>
        {refs.length > 0 && <div className="sf-picker"><small>{t('来源文档')}</small>{refs.map(({ page, blockId }, i) =>
          <button key={i} onClick={() => navigate(page.id, { blockId })}><Paperclip size={14} />{titleOf(page)}</button>)}</div>}
      </aside>}
    </div>
    {!!scope && <footer className="sf-status">
      <label><input type="checkbox" disabled={cloud.busy} checked={!!mode} onChange={e => {
        const checked = e.target.checked
        localStorage.setItem(downloadMode(scope), checked ? 'on-demand' : 'all')
        refresh(v => v + 1)
        if (!checked) void cloud.run()
      }} /> {t('超过 20 MB 的文件按需下载')}</label>
    </footer>}
    {menu && (!menu.id || target) && <ContextMenu anchor={menu} label={target?.title ?? t('文件')} close={() => setMenu(undefined)} className="sf-menu">
      {targetPage && <>
        {command(t('复制'), Copy, () => copy(batch ? selection : [targetPage.id]))}
        {command(t('创建副本'), CopyPlus, () => duplicate(batch ? selection : [targetPage.id]))}
        <hr />
      </>}
      {batch ? <>
        {command(t('移动到…'), MoveRight, () => leave(() => move(selection)))}
        {command(allFavorite ? t('取消收藏') : t('收藏'), Star, () => favorite(selection, !allFavorite))}
        <hr />
        {command(t('移入回收站'), Trash2, () => remove(selection), { danger: true })}
      </> : target ? <>
        {targetPage?.fileKind === 'folder' && command(t('打开文件夹'), Folder, () => open(target))}
        {targetPage && command(t('在新标签打开'), ExternalLink, () => navigate(target.id, { newTab: true, foreground: true }))}
        {target.hash && <>
          {command(t('预览'), Maximize2, () => showPreview(target))}
          {command(t('另存为'), Download, () => saveAs(target))}
        </>}
        <hr />
        {targetPage ? <>
          {command(t('重命名'), Pencil, () => rename(targetPage))}
          {command(t('移动到…'), MoveRight, () => leave(() => move([targetPage.id])))}
          {command(targetPage.favorite ? t('取消收藏') : t('收藏'), Star, () => favorite([targetPage.id], !targetPage.favorite))}
          {target.hash && command(t('版本历史'), History, () => leave(() => history(targetPage.id)))}
          <hr />
          {command(t('移入回收站'), Trash2, () => remove([targetPage.id]), { danger: true })}
        </> : command(t('添加到文件夹'), FolderPlus, () => addAttachment(target))}
      </> : <>
        {operations.clipboard.length > 0 && view !== 'attachments' && command(t('粘贴'), ClipboardPaste, () => duplicate(operations.clipboard, parent))}
        {operations.undo.length > 0 && command(t('撤销'), Undo2, () => undo())}
        {operations.redo.length > 0 && command(t('重做'), Redo2, () => undo(true))}
        {command(t('新建文件夹'), FolderPlus, createFolder)}
        {command(t('导入文件'), Upload, () => upload(false), { disabled: !!busy })}
        {command(t('导入文件夹'), Folder, () => upload(true), { disabled: !!busy })}
        <hr />
        {command(grid ? t('列表视图') : t('网格视图'), grid ? List : Grid2X2, () => setGrid(!grid))}
      </>}
    </ContextMenu>}
    {full && preview && <PreviewModal {...preview} step={stepFile} close={() => setFull(false)} />}
    {action && (action.kind === 'create' || actionPage) && <Modal initialFocus={nameField} title={action.kind === 'create' ? t('新建文件夹') : action.kind === 'trash' ? t('移入回收站') : t('重命名')} close={() => setAction(undefined)}>
      <form className="form-stack" onSubmit={e => {
        e.preventDefault()
        void run(async () => {
          if (action.kind === 'create') await add([{ path: [filename(name)], id: null, size: 0 }])
          else if (actionPage && action.kind === 'rename') await recordFiles(commit, w => changeFile(w, actionPage, { title: filename(name) }))
          else if (action.kind === 'trash') trash(action.ids)
          setAction(undefined)
        })
      }}>
        {action.kind === 'trash' ? <p>{action.ids.length > 1
          ? t('将选中的 {0} 项及其内容移入回收站？', action.ids.length)
          : t('将「{0}」及其内容移入回收站？', actionPage?.title ?? '')}
          {action.ids.some(id => index.links.has(id)) && t('相关文档中的文件引用将暂时失效。')}</p>
          : <input ref={nameField} required value={name} onChange={e => setName(e.target.value)}
            onFocus={e => {
              const dot = actionPage?.fileKind === 'file' ? name.lastIndexOf('.') : -1
              e.currentTarget.setSelectionRange(0, dot > 0 ? dot : name.length)
            }} />}
        <div className="modal-actions"><button type="button" className="soft-button" onClick={() => setAction(undefined)}>{t('取消')}</button>
          <button className="primary">{action.kind === 'trash' ? t('移入回收站') : t('确定')}</button></div>
      </form>
    </Modal>}
  </section>
}
