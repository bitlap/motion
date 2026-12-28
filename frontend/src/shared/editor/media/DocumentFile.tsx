import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type MouseEventHandler, type RefObject } from 'react'
import { AlignLeft, ArrowUpRight, Download, Eye, File, FileArchive, FileCode2, FileImage, FileSpreadsheet, FileText, FileVideo, Folder, IdCard, Maximize2, PanelTop, Pin, Link2 } from 'lucide-react'
import { ancestry, titleOf, type Asset, type FileDisplay, type Page } from '../../data/model'
import { fileSize } from '../../files/parts'
import { getLocale, useTranslation } from '../../i18n'
import type { OpenPage } from '../../workspace/navigation/tabs'
import { BlockPopover } from '../blocks/BlockPopover'
import './document-file.css'

const PreviewModal = lazy(() => import('../../files/FilePreview'))
const FilePreview = lazy(() => import('../../files/FilePreview').then(m => ({ default: m.FilePreview })))

type FileInfo = { id: string; name: string; asset: Asset }

function FileBadge({ name, folder }: { name: string; folder?: boolean }) {
  const [Icon, tone] = folder ? [Folder, 'blue'] :
    /\.(png|webp|gif|jpe?g|bmp|heic|avif|svg)$/i.test(name) ? [FileImage, 'gold'] :
    /\.(mp[34]|m4v|mov|webm|ogg|wav|m4a)$/i.test(name) ? [FileVideo, 'purple'] :
    /\.(csv|tsv|xlsx?)$/i.test(name) ? [FileSpreadsheet, 'green'] :
    /\.pdf$/i.test(name) ? [FileText, 'red'] :
    /\.(zip|tar|gz|rar|7z)$/i.test(name) ? [FileArchive, 'gold'] :
    /\.(json|ts|js|sql|py|rs|java|go)$/i.test(name) ? [FileCode2, 'blue'] :
    /\.(md|txt|docx?)$/i.test(name) ? [FileText, 'blue'] : [File, 'gray']
  return <span className="doc-file-badge" data-tone={tone}><Icon size={22} strokeWidth={1.8} /></span>
}

// 悬停只读元数据，不拉取附件。阅读和输入两种状态共用一个浮层。
export function FileMentionDetails({ spaceName, spaceNames, editor, pages, assets, openPage }: {
  spaceName?: string; spaceNames?: Map<string,string>
  editor: RefObject<HTMLDivElement | null>; pages: Page[]; assets: Record<string, Asset>; openPage: OpenPage
}) {
  const t = useTranslation()
  const [anchor, setAnchor] = useState<HTMLElement>()
  const [failure, fail] = useState('')
  const open = useRef(openPage)
  open.current = openPage
  const [preview, setPreview] = useState<FileInfo>()
  const timer = useRef<number>(undefined)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = editor.current
    if (!root) return

    const mention = (el: EventTarget | null) => el instanceof Element ? el.closest<HTMLElement>('[data-file-mention]') : null
    function show(event: Event) {
      const el = mention(event.target)
      if (!el) return
      clearTimeout(timer.current)
      fail('')
      timer.current = window.setTimeout(() => { if (el.isConnected) setAnchor(el) }, 180)
    }
    function hide(event: Event) {
      if (event.type !== 'keydown' && !mention(event.target)) return
      clearTimeout(timer.current)
      if (event.type === 'keydown') setAnchor(undefined)
      else timer.current = window.setTimeout(() => setAnchor(undefined), 210)
    }
    function click(event: MouseEvent) {
      const el = mention(event.target)
      if (el?.dataset.fileMention && el.closest('.inline-block-input')) open.current(el.dataset.fileMention, event)
    }
    root.addEventListener('mouseover', show)
    root.addEventListener('focusin', show)
    root.addEventListener('mouseout', hide)
    root.addEventListener('focusout', hide)
    root.addEventListener('click', click)
    root.addEventListener('keydown', hide)
    return () => {
      clearTimeout(timer.current)
      root.removeEventListener('mouseover', show)
      root.removeEventListener('focusin', show)
      root.removeEventListener('mouseout', hide)
      root.removeEventListener('focusout', hide)
      root.removeEventListener('click', click)
      root.removeEventListener('keydown', hide)
    }
  }, [editor])
  if (preview) return <Suspense fallback={null}><PreviewModal {...preview} close={() => { setPreview(undefined); setAnchor(undefined) }} /></Suspense>
  if (!anchor?.isConnected) return null
  const page = pages.find(p => p.id === anchor.dataset.fileMention && p.fileKind)
  if (!page) return null
  const asset = assets[page.blocks[0]?.asset ?? '']
  const path = [spaceNames?.get(page.id) ?? spaceName, t('文件'), ...ancestry(page.id, pages).slice(0, -1).map(titleOf)]
  const modified = new Date(page.updatedAt).toLocaleString(getLocale(), { dateStyle:'medium', timeStyle:'short' })
  return <BlockPopover anchor={anchor} panel={panel} animated className="file-mention-tip">
    <div role="tooltip" onMouseEnter={() => clearTimeout(timer.current)} onMouseLeave={() => setAnchor(undefined)}>
      <FileBadge name={page.title} folder={page.fileKind === 'folder'} />
      <div className="doc-file-meta"><strong>{titleOf(page)}</strong>
        <small>{page.fileKind === 'folder' ? t('文件夹') : asset ? fileSize(asset.size) : t('附件不可用')} · {modified}</small>
      </div>
      <div className="doc-file-path"><Folder size={13} />{path.filter(Boolean).join(' / ')}</div>
      <div className="doc-file-links">
        {asset && <>
          <button onClick={() => setPreview({ id: page.blocks[0].asset!, name:page.title, asset })}>{t('预览')}</button>
          <button onClick={() => void saveFile({ id:page.blocks[0].asset!, asset, name:page.title }).catch(()=>fail(t('附件不可用')))}>{t('下载')}</button>
        </>}
        <button onClick={event => { setAnchor(undefined); openPage(page.id, event) }}>{t('在文件中打开')}</button>
      </div>
      {failure && <small className="form-error" role="alert">{failure}</small>}
    </div>
  </BlockPopover>
}

function EmbeddedFile({ file }: { file: FileInfo }) {
  const t = useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [deferred, setDeferred] = useState<boolean | undefined>(file.asset.parts ? undefined : false)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '160px' })
    observer.observe(host.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (visible && deferred === undefined) void import('../../files/offline').then(m => setDeferred(m.isDeferred(file.id)))
  }, [visible, file.id, deferred])
  return <div className="doc-file-embedded" ref={host}>
    {visible && (deferred ? <button className="soft-button" onClick={() => setDeferred(false)}><Download size={15}/>{t('下载并预览')}</button>
      : deferred === false && <Suspense fallback={null}><FilePreview {...file} embedded /></Suspense>)}
  </div>
}

const modes = [
  ['name', '仅文件名', AlignLeft],
  ['card', '文件卡片', IdCard],
  ['preview', '文件名和预览', PanelTop],
] as const

async function saveFile(file: FileInfo) {
  if (file.asset.parts) await (await import('../../files/offline')).ensureOffline(file.id, file.asset)
  await (await import('../../files/FilePreview')).outputFile(file.id, file.asset, file.name)
}

export function DocumentFile({ relink, toggleFixed, fixed, file, display = 'card', change, open, report }: {
  relink?:()=>void; toggleFixed?: () => void; fixed?: boolean
  file: FileInfo; display?: FileDisplay; change: (value: FileDisplay) => void
  open?: MouseEventHandler<HTMLButtonElement>; report: (message: string) => void
}) {
  const t = useTranslation()
  const [expanded, expand] = useState(false)
  const [busy, setBusy] = useState(false)
  const tools = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(false)
  // 仅在使用工具栏时测量，窄分栏和贴近滚动区顶部的卡片也能操作。
  useLayoutEffect(() => {
    const bar = tools.current
    const host = bar?.parentElement
    if (!active || !bar || !host) return
    const scroller = host.closest('.workspace-body')
    const position = () => {
      const bounds = scroller?.getBoundingClientRect()
      const rect = host.getBoundingClientRect()
      const right = Math.min(bounds?.right ?? innerWidth, innerWidth) - 8
      const left = Math.max(bounds?.left ?? 0, 0) + 8
      const x = rect.left + Math.max(0, (rect.width - bar.offsetWidth) / 2)
      bar.style.left = Math.max(left, Math.min(x, right - bar.offsetWidth)) - rect.left + 'px'
      const below = rect.top - bar.offsetHeight - 8 < (bounds?.top ?? 0)
      bar.toggleAttribute('data-below', below)
      const bottom = Math.min(bounds?.bottom ?? innerHeight, innerHeight)
      bar.style.top = below ? Math.min(rect.height + 6, bottom - rect.top - bar.offsetHeight - 8) + 'px' : ''
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(host)
    scroller?.addEventListener('scroll', position)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      scroller?.removeEventListener('scroll', position)
      window.removeEventListener('resize', position)
    }
  }, [active])
  async function download() {
    setBusy(true)
    try {
      await saveFile(file)
    } catch (e) { report(t(e instanceof Error ? e.message : String(e))) }
    finally { setBusy(false) }
  }
  return <div className="doc-file" data-display={display}
    onPointerEnter={() => setActive(true)} onPointerLeave={e => setActive(e.currentTarget.matches(':focus-within'))}
    onFocus={() => setActive(true)} onBlur={e => setActive(e.currentTarget.matches(':hover'))}>
    <button type="button" className="doc-file-header" onClick={() => expand(true)} aria-label={t('预览') + ' ' + file.name}>
      {display === 'name' ? <File size={16} /> : <FileBadge name={file.name} />}
      <span className="doc-file-meta"><strong title={file.name}>{file.name}</strong>
        {display !== 'name' && <small>{fileSize(file.asset.size)}</small>}
      </span>
      {display !== 'name' && <Eye size={18} />}
    </button>
    <div ref={tools} className="doc-file-tools" role="toolbar" aria-label={t('文件')}>
      <button type="button" title={t('放大预览')} onClick={() => expand(true)}><Maximize2 size={16}/></button>
      <button type="button" title={t('下载')} disabled={busy} onClick={download}><Download size={16}/></button>
      <span className="image-toolbar-divider" />
      {modes.map(([value, label, Icon]) => <button type="button" key={value} title={t(label)} aria-pressed={display === value}
        onClick={() => change(value)}><Icon size={17}/></button>)}
      {relink && <button type="button" title={t('重新关联文件')} onClick={relink}><Link2 size={15}/></button>}
      {toggleFixed && <button type="button" title={fixed ? t('跟随最新版本') : t('固定当前版本')} aria-pressed={!!fixed} onClick={toggleFixed}><Pin size={15}/></button>}
      {open && <><span className="image-toolbar-divider" />
        <button type="button" title={t('在文件中打开')} onClick={open}><ArrowUpRight size={17}/></button></>}
    </div>
    {display === 'preview' && <EmbeddedFile key={file.id} file={file} />}
    {expanded && <Suspense fallback={null}><PreviewModal {...file} close={() => expand(false)} /></Suspense>}
  </div>
}
