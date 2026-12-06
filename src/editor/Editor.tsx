import { useTranslation, translate } from '../i18n'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { AlignLeft, ArrowDown, ArrowUp, ArrowUpRight, Bold, CheckSquare, ChevronRight, Code2, Columns2, FileText, GripVertical, Heading1, Heading2, Heading3, Image, Info, Italic, Link, List, ListOrdered, Minus, Palette, Paperclip, Plus, Quote, Trash2, type LucideIcon } from 'lucide-react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { block, titleOf, type Asset, type Block, type BlockKind, type ColorRange, type Page, type TextColor } from '../data/model'
import { useBlockDrag } from './block-drag'
import { recordBlocks, restoreBlocks, type BlockHistory } from './block-history'
import { blockRows, normalizeColumns, placeBlock, removeFromColumns, type BlockSide } from './block-layout'
import { hasInlineMarkdown, listContinuation, markdownShortcut, stripClosingFence } from './markdown-input'
import { blobBuffer, readAsset } from '../data/storage'
import type { OpenPage } from '../workspace/tabs'
import { paintText, remarkTextColors, shiftTextColors, textColors } from './text-colors'

const CodeBlock = lazy(() => import('./CodeBlock').then(module => ({ default: module.CodeBlock })))

const choices: { kind: BlockKind; label: string; icon: LucideIcon; keywords: string }[] = [
  { kind: 'text', label: '正文', icon: AlignLeft, keywords: 'text paragraph' },
  { kind: 'h1', label: '一级标题', icon: Heading1, keywords: 'h1 heading' },
  { kind: 'h2', label: '二级标题', icon: Heading2, keywords: 'h2 heading' },
  { kind: 'h3', label: '三级标题', icon: Heading3, keywords: 'h3 heading' },
  { kind: 'bullet', label: '项目列表', icon: List, keywords: 'bullet list' },
  { kind: 'numbered', label: '数字列表', icon: ListOrdered, keywords: 'number ordered list' },
  { kind: 'todo', label: '待办事项', icon: CheckSquare, keywords: 'todo checkbox' },
  { kind: 'toggle', label: '折叠内容', icon: ChevronRight, keywords: 'toggle details' },
  { kind: 'quote', label: '引用', icon: Quote, keywords: 'quote' },
  { kind: 'callout', label: '提示框', icon: Info, keywords: 'callout info' },
  { kind: 'code', label: '代码', icon: Code2, keywords: 'code' },
  { kind: 'divider', label: '分割线', icon: Minus, keywords: 'divider' },
  { kind: 'page', label: '页面链接', icon: Link, keywords: 'link page' },
  { kind: 'image', label: '图片', icon: Image, keywords: 'image photo' },
  { kind: 'file', label: '附件', icon: Paperclip, keywords: 'file' },
  { kind: 'markdown', label: 'Markdown', icon: FileText, keywords: 'markdown table' },
]

export function useAssetUrl(id: string | undefined, type: string | undefined) {
  const [result, setResult] = useState<{ id: string; url: string }>()
  useEffect(() => {
    if (!id) return
    let active = true
    let url = ''
    readAsset(id).then(bytes => {
      if (!active) return
      url = URL.createObjectURL(new Blob([blobBuffer(bytes)], { type }))
      setResult({ id, url })
    }).catch(() => {
      if (active) setResult({ id, url: '' })
    })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, type])
  return result?.id === id ? result?.url : undefined
}

function Attachment({ id, text, image, assets }: { id: string; text?: string; image?: boolean; assets: Record<string, Asset> }) {
  const t = useTranslation()
  const asset = Object.hasOwn(assets, id) ? assets[id] : undefined
  const url = useAssetUrl(asset ? id : undefined, asset?.type)
  if (!asset || url === '') return <span className="inline-missing">{t('附件不可用')}{text}</span>
  if (!url) return <span className="inline-missing">{t('加载附件…')}</span>
  if (image) return <img className="note-image" alt={text || asset.name} src={url} loading="lazy" />
  return <a className="file-link" href={url} download={asset.name}><Paperclip size={15} />{text || asset.name}</a>
}

function MarkdownText({ text, colors, assets, openPage }: { text: string; colors?: ColorRange[]; assets: Record<string, Asset>; openPage: OpenPage }) {
  return <Markdown remarkPlugins={[remarkGfm, [remarkTextColors, colors, true]]} urlTransform={url => {
    if (/^motion-(?:page|asset):[\w-]+$/.test(url)) return url
    return defaultUrlTransform(url)
  }} components={{
    a: ({ href, children }) => {
      if (href?.startsWith('motion-page:')) return <button className="inline-page" onClick={event => openPage(href.slice(12), event)}>{children}</button>
      if (href?.startsWith('motion-asset:')) return <Attachment id={href.slice(13)} text={typeof children === 'string' ? children : undefined} assets={assets} />
      return <a href={href} target="_blank" rel="noreferrer">{children}</a>
    },
    img: ({ src, alt }) => {
      if (typeof src !== 'string') return null
      if (src.startsWith('motion-asset:')) return <Attachment id={src.slice(13)} text={alt} assets={assets} image />
      return <img className="note-image" src={src} alt={alt ?? ''} loading="lazy" referrerPolicy="no-referrer" />
    },
  }}>{text}</Markdown>
}

function sourceCaret(container: HTMLElement, source: string, x: number, y: number) {
  const nodePosition = document.caretPositionFromPoint?.(x, y)
  const range = nodePosition ? undefined : document.caretRangeFromPoint?.(x, y)
  const node = nodePosition?.offsetNode ?? range?.startContainer
  const offset = nodePosition?.offset ?? range?.startOffset
  const element = node instanceof Element ? node : node?.parentElement
  const marked = element?.closest<HTMLElement>('[data-source-from]')
  if (!node || offset === undefined || !marked || !container.contains(marked)) return source.length
  const prefix = document.createRange()
  prefix.selectNodeContents(marked)
  prefix.setEnd(node, offset)
  const visibleOffset = prefix.toString().length
  const from = Number(marked.dataset.sourceFrom)
  const to = Number(marked.dataset.sourceTo)
  const text = marked.textContent ?? ''
  const raw = source.slice(from, to)
  if (raw === text) return from + visibleOffset
  if (!visibleOffset) return from
  if (visibleOffset >= text.length) return Math.min(to, source.length)

  // Escaped punctuation and character references can represent a single visible character.
  let rawOffset = 0
  let decoder: HTMLTextAreaElement | undefined
  for (let index = 0; index < visibleOffset && rawOffset < raw.length; index++) {
    if (raw[rawOffset] === '\\' && raw[rawOffset + 1] === text[index]) rawOffset++
    else if (raw[rawOffset] === '&') {
      const entity = raw.slice(rawOffset).match(/^&(?:#x[\da-f]+|#\d+|[a-z][a-z\d]*);/i)?.[0]
      if (entity) {
        decoder ??= document.createElement('textarea')
        decoder.innerHTML = entity
        const decoded = decoder.value
        if (decoded !== entity && text.startsWith(decoded, index)) {
          index += decoded.length - 1
          rawOffset += entity.length
          continue
        }
      }
    }
    rawOffset++
  }
  return from + rawOffset
}

function BlockMenu({ id, query, selected, animated, focus, select, pick, close }: {
  id: string; query: string; selected: number; animated?: boolean; focus: boolean
  select: (index: number) => void; pick: (kind: BlockKind) => void; close: () => void
}) {
  const t = useTranslation()
  const list = useRef<HTMLDivElement>(null)
  const matching = matchChoices(query)
  useLayoutEffect(() => {
    if (focus) list.current?.focus({ preventScroll: true })
  }, [focus])
  useEffect(() => {
    const container = list.current
    const option = container?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!container || !option) return
    const top = option.offsetTop
    const bottom = top + option.offsetHeight
    if (top < container.scrollTop) container.scrollTop = top
    else if (bottom > container.scrollTop + container.clientHeight) container.scrollTop = bottom - container.clientHeight
  }, [selected, query])
  return <div ref={list} id={id} className={`block-popover popover ${animated ? 'popover-enter' : ''}`} role="listbox" aria-label={t('块类型')}
    tabIndex={focus ? -1 : undefined} aria-activedescendant={matching.length ? `${id}-${selected}` : undefined}
    onKeyDown={event => {
      if (event.key === 'Escape') close()
      if (!matching.length || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return
      event.preventDefault()
      if (event.key === 'Enter') pick(matching[selected].kind)
      else select((selected + (event.key === 'ArrowDown' ? 1 : -1) + matching.length) % matching.length)
    }}>
    {matching.length ? matching.map(({ kind, label, icon: Icon }, index) => (
      <button key={kind} id={`${id}-${index}`} type="button" role="option" aria-selected={selected === index} tabIndex={-1}
        onMouseDown={event => event.preventDefault()} onClick={() => pick(kind)}>
        <span className="choice-icon"><Icon size={16} /></span>{t(label)}
      </button>
    )) : <div className="quiet-empty">{t('没有匹配的块')}</div>}
  </div>
}

const matchChoices = (query: string) => choices.filter(item => `${item.label} ${translate(item.label)} ${item.keywords}`.toLowerCase().includes(query.toLowerCase()))
const inlinePreviewElements = ['p', 'strong', 'em', 'del', 'code', 'a', 'br', 'span']

function InlinePreview({ text, colors }: { text: string; colors?: ColorRange[] }) {
  if (!colors?.length && !hasInlineMarkdown(text)) return null
  return <div className="inline-preview" aria-hidden="true">
    <Markdown remarkPlugins={[remarkGfm, [remarkTextColors, colors]]} allowedElements={inlinePreviewElements} unwrapDisallowed
      components={{ a: ({ children }) => <span className="inline-preview-link">{children}</span> }}>{text}</Markdown>
  </div>
}

type EditorProps = {
  page: Page; pages: Page[]; assets: Record<string, Asset>
  history: BlockHistory
  update: (blocks: Block[]) => void; openPage: OpenPage
  addAttachment: (file: File) => Promise<string>; report: (message: string) => void
}

export function Editor({ page, pages, assets, history, update: saveBlocks, openPage, addAttachment, report }: EditorProps) {
  const t = useTranslation()
  const [editing, setEditing] = useState<string>()
  const [menu, setMenu] = useState<{ id: string; mode: 'type' | 'options' | 'link' | 'color'; query: string; selected?: number; animated?: boolean; range?: [number, number] }>()
  const input = useRef<HTMLTextAreaElement>(null)
  const editor = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const pendingCaret = useRef<{ id: string; offset: number }>(undefined)
  const attachment = useRef<HTMLInputElement>(null)
  const pendingAsset = useRef<{ id: string; kind: 'image' | 'file' } | null>(null)
  const current = useRef(page.blocks)
  current.current = page.blocks
  const editingKind = page.blocks.find(item => item.id === editing)?.kind
  const drag = useBlockDrag(editor, (id, target) => move(id, target.id, target.side), () => setMenu(undefined))

  useEffect(() => () => { history.group = undefined }, [history])

  function editState() {
    const field = input.current
    return {
      blocks: current.current,
      caret: field && editing ? { id: editing, offset: field.selectionStart } : undefined,
    }
  }

  function update(blocks: Block[], typing?: string) {
    recordBlocks(history, editState(), blocks, typing)
    current.current = blocks
    saveBlocks(blocks)
  }

  function undoOrRedo(redo: boolean) {
    const entry = restoreBlocks(history, editState(), redo)
    if (!entry) return
    pendingCaret.current = entry.caret
    setEditing(entry.caret?.id)
    setMenu(undefined)
    current.current = entry.blocks
    saveBlocks(entry.blocks)
  }

  useEffect(() => {
    function canRestore(target: EventTarget | null) {
      if (document.querySelector('dialog[open]') || !(target instanceof HTMLElement)) return false
      if (target === document.body) return true
      if (!editor.current?.contains(target)) return false
      return !target.matches('input, textarea, [contenteditable]') || target === input.current ||
        target.matches('.toggle-block textarea, .cm-content')
    }
    function shortcut(event: globalThis.KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing || event.keyCode === 229 || !canRestore(event.target)) return
      const key = event.key.toLowerCase()
      if (key !== 'z' && !(key === 'y' && event.ctrlKey)) return
      event.preventDefault()
      event.stopPropagation()
      undoOrRedo(event.shiftKey || key === 'y')
    }
    function nativeEdit(event: InputEvent) {
      if ((event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') || !canRestore(event.target)) return
      event.preventDefault()
      undoOrRedo(event.inputType === 'historyRedo')
    }
    window.addEventListener('keydown', shortcut, true)
    window.addEventListener('beforeinput', nativeEdit, true)
    return () => {
      window.removeEventListener('keydown', shortcut, true)
      window.removeEventListener('beforeinput', nativeEdit, true)
    }
  })

  useEffect(() => {
    if (!menu) return
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || event.target.closest('[data-editor-block]')?.getAttribute('data-editor-block') !== menu.id) setMenu(undefined)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [menu])

  useLayoutEffect(() => {
    if (!editing || !input.current) return
    if (document.activeElement !== input.current) input.current.focus({ preventScroll: true })
    if (pendingCaret.current?.id === editing) {
      const offset = pendingCaret.current.offset
      input.current.setSelectionRange(offset, offset)
      pendingCaret.current = undefined
    }
  }, [editing, editingKind, page.blocks])

  useEffect(() => {
    const field = input.current
    if (!field) return
    field.style.height = '0px'
    field.style.height = `${field.scrollHeight}px`
  }, [page.blocks, editing])

  const definitions = page.blocks.filter(item => /^\[[^\]]+\]:\s/.test(item.text)).map(item => item.text).join('\n')
  const renderMarkdown = (item: Block) => <MarkdownText text={definitions ? `${item.text}\n\n${definitions}` : item.text} colors={item.colors} assets={assets} openPage={openPage} />

  function change(id: string, patch: Partial<Block>, typing = false) {
    if (!current.current.some(item => item.id === id)) return
    update(current.current.map(item => item.id === id ? { ...item,
      ...(patch.text !== undefined && { colors: shiftTextColors(item.colors, item.text, patch.text) }), ...patch,
    } : item), typing ? id : undefined)
  }

  function add(afterId?: string, reveal?: 'pointer' | 'keyboard') {
    const index = afterId ? current.current.findIndex(candidate => candidate.id === afterId) : -1
    const item = { ...block(), column: current.current[index]?.column }
    const position = index === -1 ? current.current.length : index + 1
    const next = [...current.current]
    next.splice(position, 0, item)
    update(next)
    setEditing(item.id)
    setMenu(reveal ? { id: item.id, query: '', mode: 'type', animated: reveal === 'pointer' } : undefined)
  }

  function replaceAndInsert(item: Block, patch: Partial<Block>, next: Block) {
    const index = current.current.findIndex(candidate => candidate.id === item.id)
    if (index < 0) return
    const blocks = [...current.current]
    blocks.splice(index, 1, { ...item, ...patch }, { ...next, column: item.column })
    pendingCaret.current = { id: next.id, offset: 0 }
    update(blocks)
    setEditing(next.id)
    setMenu(undefined)
  }

  function turnInto(item: Block, patch: Partial<Block>) {
    pendingCaret.current = { id: item.id, offset: 0 }
    change(item.id, { extra: undefined, checked: undefined, fence: undefined,
      ...(patch.kind === 'code' ? { color: undefined, colors: undefined } : {}), ...patch })
    setMenu(undefined)
  }

  function choose(item: Block, kind: BlockKind) {
    const text = item.text.startsWith('/') ? '' : item.text
    if (kind === 'page') {
      change(item.id, { kind, text, target: undefined })
      setEditing(undefined)
      setMenu({ id: item.id, query: '', mode: 'link' })
      return
    }
    if (kind === 'image' || kind === 'file') {
      pendingAsset.current = { id: item.id, kind }
      if (attachment.current) {
        attachment.current.accept = kind === 'image' ? 'image/*' : '*/*'
        attachment.current.click()
      }
    } else {
      change(item.id, {
        kind, text,
        ...(kind !== item.kind && { fence: undefined }),
        ...(kind === 'code' && item.kind !== 'code' && { extra: undefined, color: undefined, colors: undefined }),
        ...(kind === 'todo' && { checked: false }),
      })
    }
    setMenu(undefined)
    setEditing(kind === 'divider' || kind === 'image' || kind === 'file' ? undefined : item.id)
  }

  function move(from: string, target: string, side: BlockSide) {
    const next = placeBlock(current.current, from, target, side)
    if (next !== current.current) update(next)
  }

  function splitColumn(item: Block) {
    const next = block()
    update(placeBlock([...current.current, next], next.id, item.id, 'right'))
    setMenu(undefined)
    setEditing(next.id)
  }

  function showColors(item: Block, useSelection = false) {
    const field = useSelection ? input.current : undefined
    const range: [number, number] | undefined = field && field.selectionEnd > field.selectionStart ? [field.selectionStart, field.selectionEnd] : undefined
    setMenu({ id: item.id, mode: 'color', query: '', range })
  }

  function setColor(item: Block, color?: TextColor) {
    const range = menu?.range
    if (range) change(item.id, { colors: paintText(item.colors, ...range, color) })
    else change(item.id, { color })
    setMenu(undefined)
  }

  function format(item: Block, marker: string) {
    const field = input.current
    if (!field) return
    const { selectionStart: start, selectionEnd: end } = field
    const prefix = item.text.slice(0, start) + marker + item.text.slice(start)
    const offset = end + marker.length
    const text = prefix.slice(0, offset) + marker + prefix.slice(offset)
    change(item.id, { text, colors: shiftTextColors(shiftTextColors(item.colors, item.text, prefix), prefix, text) })
    requestAnimationFrame(() => {
      field.focus()
      field.setSelectionRange(start + marker.length, end + marker.length)
    })
  }

  function handleKey(event: KeyboardEvent<HTMLTextAreaElement>, item: Block, index: number) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
    const field = event.currentTarget
    const plainKey = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
    const atEnd = field.selectionStart === field.value.length && field.selectionEnd === field.value.length
    if (plainKey && atEnd && (event.key === ' ' || event.key === 'Enter')) {
      const shortcut = markdownShortcut(item.kind, field.value, event.key === ' ' ? 'space' : 'enter')
      if (shortcut) {
        event.preventDefault()
        if (shortcut.kind === 'divider') replaceAndInsert(item, shortcut, block())
        else turnInto(item, shortcut)
        return
      }
    }
    if ((event.metaKey || event.ctrlKey) && ['b', 'i'].includes(event.key.toLowerCase())) {
      event.preventDefault()
      format(item, event.key.toLowerCase() === 'b' ? '**' : '*')
    } else if (event.key === 'Escape') {
      if (menu) setMenu(undefined)
      else event.currentTarget.blur()
    } else if (menu?.id === item.id && menu.mode === 'type' && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) && !event.shiftKey) {
      const matching = matchChoices(menu.query)
      if (matching.length) {
        event.preventDefault()
        const position = menu.selected ?? 0
        if (event.key === 'Enter') choose(item, matching[position].kind)
        else setMenu({ ...menu, selected: (position + (event.key === 'ArrowDown' ? 1 : -1) + matching.length) % matching.length })
      }
    } else if (plainKey && event.key === 'Enter' && item.kind !== 'markdown' && item.kind !== 'toggle') {
      event.preventDefault()
      const next = listContinuation(item)
      if (next && !item.text) turnInto(item, { kind: 'text' })
      else {
        const { selectionStart: start, selectionEnd: end } = field
        const before = item.text.slice(0, start)
        const after = item.text.slice(end)
        replaceAndInsert(item, { text: before, colors: shiftTextColors(item.colors, item.text, before) }, {
          ...block('text', after), ...next, color: item.color,
          colors: item.colors?.flatMap(range => range.to > end ? [{ ...range, from: Math.max(0, range.from - end), to: range.to - end }] : []),
        })
      }
    } else if (event.key === 'Backspace' && !item.text && ['h1', 'h2', 'h3', 'bullet', 'numbered', 'todo', 'quote'].includes(item.kind)) {
      event.preventDefault()
      turnInto(item, { kind: 'text' })
    } else if (event.key === 'Backspace' && !item.text && current.current.length > 1) {
      event.preventDefault()
      const previous = current.current[index - 1]
      update(normalizeColumns(current.current.filter(candidate => candidate.id !== item.id)))
      setEditing(previous?.id)
      setMenu(undefined)
    }
  }

  function render(item: Block, content: ReactNode) {
    switch (item.kind) {
      case 'h1': return <div className="block-heading big">{content}</div>
      case 'h2': return <div className="block-heading">{content}</div>
      case 'h3': return <div className="block-heading small">{content}</div>
      case 'todo': return <div className={`check-block ${item.checked ? 'checked' : ''}`}>
        <input aria-label={t('切换待办完成状态')} type="checkbox" checked={!!item.checked} onChange={event => change(item.id, { checked: event.target.checked })} />{content}
      </div>
      case 'bullet': return <div className="list-block"><span>•</span>{content}</div>
      case 'numbered': return <div className="list-block"><span>{item.extra || '1'}.</span>{content}</div>
      case 'quote': return <blockquote className="quote-block">{content}</blockquote>
      case 'callout': return <div className="callout"><Info size={17} />{content}</div>
      case 'code': return <Suspense fallback={<pre className="code-block code-loading">{item.text || t('输入代码')}</pre>}>
        <CodeBlock source={item.text} language={item.extra} focus={editing === item.id} report={report}
          changeLanguage={extra => change(item.id, { extra })} changeSource={text => change(item.id, { text }, true)}
          finishFence={value => {
            if (!item.fence) return false
            const source = stripClosingFence(value, item.fence)
            if (source === undefined) return false
            replaceAndInsert(item, { text: source, fence: undefined }, block())
            return true
          }} />
      </Suspense>
      case 'toggle': return <details className="toggle-block"><summary>{content}</summary>
        <textarea aria-label={t('折叠内容正文')} value={item.extra ?? ''} onChange={event => change(item.id, { extra: event.target.value }, true)} placeholder={t('展开后显示的内容')} />
      </details>
      case 'divider': return <hr className="block-divider" />
      case 'page': {
        const target = pages.find(other => other.id === item.target)
        return <button className="page-link-block" onClick={event => item.target ? openPage(item.target, event) : setMenu({ id: item.id, mode: 'link', query: '' })}>
          <span className="page-link-icon"><FileText size={16} /></span><span>{target ? titleOf(target) : item.target ? t('打开页面') : t('选择页面')}</span><ArrowUpRight size={15} />
        </button>
      }
      case 'image':
      case 'file': return item.asset ? <Attachment id={item.asset} text={item.text} assets={assets} image={item.kind === 'image'} /> : <button className="soft-button" onClick={() => choose(item, item.kind)}>{t('选择文件')}</button>
      default: return content
    }
  }

  function renderRow(item: Block, index: number) {
      const editable = !['divider', 'page', 'image', 'file', 'code'].includes(item.kind)
      const active = editing === item.id && editable
      const visibleMenu = menu?.id === item.id ? menu : undefined
      const listId = `block-types-${item.id}`
      const dropClass = drag.target?.id === item.id ? `drop-${drag.target.side}` : ''
      return <div id={`block-${item.id}`} data-editor-block={item.id} data-block-color={item.color}
        className={`editor-row ${active ? 'is-editing' : ''} ${dropClass} ${drag.dragging === item.id ? 'block-dragging' : ''}`} key={item.id}>
        <div className="block-handles">
          <button className="icon-button" title={t('在下方添加块')} onClick={event => add(item.id, event.detail > 0 ? 'pointer' : 'keyboard')}><Plus size={14} /></button>
          <button className="icon-button grab" title={t('拖动块或打开块菜单')} aria-expanded={!!visibleMenu}
            {...drag.handlers(item.id)} onClick={event => {
              if (event.detail === 0 || drag.keyboardOrClick()) setMenu(visibleMenu ? undefined : { id: item.id, query: '', mode: 'options', animated: event.detail > 0 })
            }}><GripVertical size={15} /></button>
        </div>
        {render(item, active ? <div className="block-edit">
          <div className="format-bar">
            <button className="icon-button" title={t('粗体')} onMouseDown={event => event.preventDefault()} onClick={() => format(item, '**')}><Bold size={13} /></button>
            <button className="icon-button" title={t('斜体')} onMouseDown={event => event.preventDefault()} onClick={() => format(item, '*')}><Italic size={13} /></button>
            <button className="icon-button" title={t('行内代码')} onMouseDown={event => event.preventDefault()} onClick={() => format(item, '`')}><Code2 size={13} /></button>
            <button className="icon-button" title={t('文字颜色')} aria-expanded={visibleMenu?.mode === 'color'} onMouseDown={event => event.preventDefault()} onClick={() => showColors(item, true)}><Palette size={14} /></button>
          </div>
          <textarea ref={input} value={item.text} aria-label={t('编辑块')} placeholder={t('输入 / 选择块类型')} rows={1}
            aria-controls={visibleMenu?.mode === 'type' ? listId : undefined}
            aria-activedescendant={visibleMenu?.mode === 'type' && matchChoices(visibleMenu.query).length ? `${listId}-${visibleMenu.selected ?? 0}` : undefined}
            onKeyDown={event => handleKey(event, item, index)}
            onCompositionStart={() => { composing.current = true }}
            onCompositionEnd={() => { composing.current = false }}
            onBlur={event => {
              composing.current = false
              history.group = undefined
              if (event.relatedTarget && event.currentTarget.closest('.editor-row')?.contains(event.relatedTarget)) return
              setEditing(currentId => currentId === item.id ? undefined : currentId)
              setMenu(currentMenu => currentMenu?.id === item.id && currentMenu.mode === 'type' ? undefined : currentMenu)
            }}
            onChange={event => {
              const text = event.target.value
              change(item.id, { text }, true)
              if (text.startsWith('/') && !text.includes('\n')) setMenu({ id: item.id, query: text.slice(1).trim(), mode: 'type' })
              else if (visibleMenu?.mode === 'type') setMenu(undefined)
            }} />
          {visibleMenu?.mode !== 'type' && <InlinePreview text={item.text} colors={item.colors} />}
        </div> : editable ? <div className="block-content" tabIndex={0}
          aria-label={editable ? t('编辑内容块') : undefined}
          onClick={event => {
            if ((event.target as Element).closest('a,button,input') || !window.getSelection()?.isCollapsed) return
            if (event.detail) pendingCaret.current = { id: item.id, offset: sourceCaret(event.currentTarget, item.text, event.clientX, event.clientY) }
            setEditing(item.id)
          }}
          onKeyDown={event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setEditing(item.id) } }}>
          {item.text ? renderMarkdown(item) : <span className="block-placeholder">{t('输入 / 选择块类型')}</span>}
        </div> : null)}
        {visibleMenu?.mode === 'type' && <BlockMenu id={listId} query={visibleMenu.query} selected={visibleMenu.selected ?? 0}
          animated={visibleMenu.animated} focus={!active}
          select={selection => setMenu({ ...visibleMenu, selected: selection })}
          pick={kind => choose(item, kind)} close={() => setMenu(undefined)} />}
        {visibleMenu?.mode === 'options' && <div className={`block-popover popover ${visibleMenu.animated ? 'popover-enter' : ''}`}>
          <button onClick={event => setMenu({ id: item.id, query: '', mode: 'type', animated: event.detail > 0 })}><AlignLeft size={15} />{t('更改块类型')}</button>
          {editable && <button onClick={() => showColors(item)}><Palette size={15} />{t('文字颜色')}</button>}
          {item.column ? <button onClick={() => { update(removeFromColumns(current.current, item.id)); setMenu(undefined) }}><Columns2 size={15} />{t('移出分栏')}</button>
            : <button onClick={() => splitColumn(item)}><Columns2 size={15} />{t('并排分栏')}</button>}
          <button disabled={index === 0} onClick={() => { const target = page.blocks[index - 1]; if (target) move(item.id, target.id, 'before'); setMenu(undefined) }}><ArrowUp size={15} />{t('上移')}</button>
          <button disabled={index === page.blocks.length - 1} onClick={() => { const target = page.blocks[index + 1]; if (target) move(item.id, target.id, 'after'); setMenu(undefined) }}><ArrowDown size={15} />{t('下移')}</button>
          <button className="danger" onClick={() => { update(normalizeColumns(current.current.filter(candidate => candidate.id !== item.id))); setMenu(undefined) }}><Trash2 size={15} />{t('删除块')}</button>
        </div>}
        {visibleMenu?.mode === 'color' && <div className="block-popover popover color-palette" role="group" aria-label={visibleMenu.range ? t('选中文字颜色') : t('整块文字颜色')}>
          <button onMouseDown={event => event.preventDefault()} onClick={() => setColor(item)} aria-pressed={!visibleMenu.range && !item.color}>
            <span className="color-chip">A</span>{t('默认')}</button>
          {textColors.map(([color, name]) => <button key={color} onMouseDown={event => event.preventDefault()}
            aria-pressed={visibleMenu.range ? item.colors?.some(range => range.color === color && range.from <= visibleMenu.range![0] && range.to >= visibleMenu.range![1]) ?? false : item.color === color}
            onClick={() => setColor(item, color)}><span className="color-chip" data-text-color={color}>A</span>{t(name)}</button>)}
        </div>}
        {visibleMenu?.mode === 'link' && <div className="block-popover popover">
          <input autoFocus aria-label={t('搜索链接目标')} value={visibleMenu.query} placeholder={t('搜索页面')} onChange={event => setMenu({ ...visibleMenu, query: event.target.value })} />
          {pages.filter(other => titleOf(other).toLowerCase().includes(visibleMenu.query.toLowerCase())).slice(0, 12).map(other =>
            <button key={other.id} onClick={() => { change(item.id, { target: other.id }); setMenu(undefined) }}><FileText size={15} />{titleOf(other)}</button>)}
        </div>}
      </div>
  }

  const positions = new Map(page.blocks.map((item, index) => [item.id, index]))
  const rows = blockRows(page.blocks)
  return <div ref={editor} className="editor" aria-label={t('页面内容')} onKeyDown={event => {
    if (event.key === 'Escape' && menu) setMenu(undefined)
  }} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setMenu(undefined)
  }}>
    <input type="file" ref={attachment} className="visually-hidden" tabIndex={-1} onChange={async event => {
      const file = event.target.files?.[0]
      const pending = pendingAsset.current
      event.target.value = ''
      if (!file || !pending) return
      try {
        const id = await addAttachment(file)
        change(pending.id, { kind: pending.kind, asset: id, text: file.name })
      } catch (error) { report(error instanceof Error ? error.message : t('无法保存附件')) }
    }} />
    {rows.map(row => row.group && row.columns.every(column => column.length)
      ? <div className="editor-columns" role="group" aria-label={t('两栏布局')} key={row.key}>
        {row.columns.map((items, index) => <div className="editor-column" key={index}>
          {items.map(item => renderRow(item, positions.get(item.id)!))}
        </div>)}
      </div>
      : row.columns.flat().map(item => renderRow(item, positions.get(item.id)!)))}
    <button className="add-block" onClick={event => add(undefined, event.detail > 0 ? 'pointer' : 'keyboard')}><Plus size={17} />{t('添加块')}</button>
  </div>
}
