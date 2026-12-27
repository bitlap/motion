import { useLayoutEffect, useRef, type ClipboardEvent, type FocusEvent, type KeyboardEvent, type RefObject } from 'react'
import type { PhrasingContent } from 'mdast'
import { isTextColor, titleOf, type Page, type ColorRange } from '../../data/model'
import { inlineMarkdown } from './markdown-input'

export type BlockField = HTMLTextAreaElement | HTMLDivElement

function coloredText(value: string, start: number, colors: ColorRange[]) {
  const fragment = document.createDocumentFragment()
  let previous = 0
  for (const range of colors) {
    const from = Math.max(previous, range.from - start)
    const to = Math.min(value.length, range.to - start)
    if (to <= from) continue
    if (from > previous) fragment.append(value.slice(previous, from))
    const span = document.createElement('span')
    span.dataset.textColor = range.color
    if (range.background) span.dataset.textHighlight = "true"
    span.textContent = value.slice(from, to)
    fragment.append(span)
    previous = to
  }
  if (previous < value.length) fragment.append(value.slice(previous))
  return fragment
}

function inlineNode(node: PhrasingContent, source: string, colors: ColorRange[], pages?: Page[]): Node {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  const raw = start === undefined || end === undefined ? '' : source.slice(start, end)
  if (node.type === 'inlineMath') return document.createTextNode(raw)
  if (node.type === 'text') {
    if (raw === node.value || !raw) return start !== undefined && colors.length
      ? coloredText(node.value, start, colors) : document.createTextNode(node.value)
    const span = document.createElement('span')
    span.dataset.literal = raw
    span.dataset.original = node.value
    span.textContent = node.value
    return span
  }
  if (node.type === 'break') return document.createElement('br')
  if (node.type === 'inlineCode') {
    const code = document.createElement('code')
    code.textContent = node.value
    return code
  }
  if (node.type === 'emphasis' || node.type === 'strong' || node.type === 'delete' || node.type === 'link') {
    const element = document.createElement(node.data?.hName === 'u' ? 'u' : node.type === 'emphasis' ? 'em' : node.type === 'delete' ? 'del' : node.type === 'link' ? 'a' : 'strong')
    if (node.type === 'link') {
      const target = node.url.startsWith('motion-page:') && pages?.find(page => page.fileKind && page.id === node.url.slice(12))
      if (target && raw.startsWith('[@')) {
        // 文件提及按整体编辑。改名只影响显示，输入相邻文字时保留原引用和源偏移。
        element.contentEditable = 'false'
        element.dataset.markdown = raw
        element.dataset.fileMention = target.id
        element.textContent = '@' + titleOf(target)
        return element
      }
      const [label] = node.children
      const bareLink = node.children.length === 1 && label.type === 'text' && raw === label.value
      // Keep auto-linked text in its original form so source offsets stay valid while typing.
      if (!bareLink) element.dataset.link = node.url
      if (node.title) element.dataset.linkTitle = node.title
    }
    element.append(...node.children.map(child => inlineNode(child, source, colors, pages)))
    return element
  }
  const opaque = document.createElement('span')
  opaque.contentEditable = 'false'
  opaque.dataset.markdown = raw
  opaque.textContent = node.type === 'image' || node.type === 'imageReference' ? node.alt || '' : raw
  return opaque
}

function inlineSource(root: HTMLElement) {
  let value = ''
  const boundaries = new Map<Node, number[]>()
  const textNodes: { node: Text; start: number; end: number }[] = []
  const lineBreak = () => { if (!value.endsWith('\n')) value += '\n' }

  function scan(node: Node) {
    if (node instanceof Text) {
      const start = value.length
      value += node.data
      textNodes.push({ node, start, end: value.length })
      boundaries.set(node, Array.from({ length: node.length + 1 }, (_, index) => start + index))
      return
    }
    if (!(node instanceof HTMLElement)) return
    if (node.tagName === 'BR') {
      if (!node.hasAttribute('data-empty-line')) value += '\n'
      return
    }
    if (node.dataset.markdown !== undefined) { value += node.dataset.markdown; return }
    if (node.dataset.literal && node.textContent === node.dataset.original && node.firstChild instanceof Text) {
      const start = value.length
      value += node.dataset.literal
      const leaf = node.firstChild
      textNodes.push({ node: leaf, start, end: value.length })
      boundaries.set(leaf, Array.from({ length: leaf.length + 1 }, (_, index) => index === leaf.length ? value.length : start + index))
      boundaries.set(node, [start, value.length])
      return
    }
    const tag = node.tagName
    const code = tag === 'CODE' && node.textContent
    const ticks = code ? Math.max(1, ...Array.from(code.matchAll(/`+/g), match => match[0].length + 1)) : 0
    const fence = ticks ? '`'.repeat(ticks) : ''
    const padding = code && (/^`|`$/.test(code) || (/^ .* $/.test(code) && code.trim())) ? ' ' : ''
    const marker = tag === 'U' ? '<u>' : tag === 'STRONG' || tag === 'B' ? '**' : tag === 'EM' || tag === 'I' ? '*'
      : tag === 'DEL' || tag === 'S' || tag === 'STRIKE' ? '~~' : code ? fence + padding : ''
    const link = node.dataset.link
    const multiline = node !== root && (tag === 'DIV' || tag === 'P')
    if (multiline && value) lineBreak()
    if (node.textContent) value += link === undefined ? marker : '['
    const offsets = [value.length]
    for (const child of node.childNodes) {
      if (!(node === root && root.childNodes.length === 1 && child instanceof HTMLBRElement)) scan(child)
      offsets.push(value.length)
    }
    boundaries.set(node, offsets)
    if (node.textContent) {
      if (link !== undefined) {
        const target = /[\s()]/.test(link) ? `<${link.replaceAll('>', '%3E')}>` : link
        const title = node.dataset.linkTitle?.replaceAll('"', '\\"')
        value += `](${target}${title ? ` "${title}"` : ''})`
      } else value += tag === 'U' ? '</u>' : code ? padding + fence : marker
    }
  }
  scan(root)
  return { value, boundaries, textNodes }
}

export function readBlockField(field: BlockField) {
  if (field instanceof HTMLTextAreaElement) {
    return { value: field.value, start: field.selectionStart, end: field.selectionEnd }
  }
  const { value, boundaries } = inlineSource(field)
  const selection = document.getSelection()
  if (!selection?.rangeCount) return { value, start: value.length, end: value.length }
  const range = selection.getRangeAt(0)
  return {
    value,
    start: boundaries.get(range.startContainer)?.[range.startOffset] ?? value.length,
    end: boundaries.get(range.endContainer)?.[range.endOffset] ?? value.length,
  }
}

// The final placeholder break makes a trailing empty line editable but has no character of its own.
export function fieldEndOffset(field: HTMLElement) {
  const tail = field.lastChild
  return field.childNodes.length - Number(tail instanceof HTMLBRElement &&
    (tail.hasAttribute('data-empty-line') || tail === field.firstChild))
}

export function blockFieldAtEdge(field: BlockField, end: boolean) {
  if (field instanceof HTMLTextAreaElement) {
    return field.selectionStart === field.selectionEnd && field.selectionStart === (end ? field.value.length : 0)
  }
  const selection = document.getSelection()
  const anchor = selection?.anchorNode
  if (!selection?.isCollapsed || !anchor || !field.contains(anchor)) return false
  // A rendered edge can be inside a link, emphasis, or a colored span. Markdown offsets include invisible delimiters.
  const offset = selection.anchorOffset
  if (anchor === field) return end ? offset >= fieldEndOffset(field) : offset === 0
  if (offset !== (end ? anchor instanceof Text ? anchor.length : anchor.childNodes.length : 0)) return false
  for (let node: Node | null = anchor; node && node !== field; node = node.parentNode) {
    const sibling = end ? node.nextSibling : node.previousSibling
    if (sibling && !(end && sibling === field.lastChild && sibling instanceof HTMLBRElement && sibling.hasAttribute('data-empty-line'))) return false
  }
  return true
}

export function selectBlockField(field: BlockField, start: number, end = start) {
  if (field instanceof HTMLTextAreaElement) { field.setSelectionRange(start, end); return }
  const { value, textNodes } = inlineSource(field)
  const point = (offset: number): [Node, number] => {
    if (offset >= value.length) return [field, fieldEndOffset(field)]
    const segment = textNodes.find(candidate => candidate.end >= offset)
    return segment ? [segment.node, Math.min(segment.node.length, Math.max(0, offset - segment.start))] : [field, 0]
  }
  document.getSelection()?.setBaseAndExtent(...point(start), ...point(end))
}

export function splitBlockField(field: BlockField) {
  const { value, start, end } = readBlockField(field)
  const selection = document.getSelection()
  if (field instanceof HTMLTextAreaElement || !selection?.rangeCount) return [value.slice(0, start), value.slice(end)]
  const selected = selection.getRangeAt(0)
  if (!field.contains(selected.commonAncestorContainer)) return [value, '']
  const before = document.createRange()
  before.setStart(field, 0)
  before.setEnd(selected.startContainer, selected.startOffset)
  const after = document.createRange()
  after.setStart(selected.endContainer, selected.endOffset)
  after.setEnd(field, field.childNodes.length)
  return [before, after].map(range => {
    const part = document.createElement('div')
    part.append(range.cloneContents())
    return inlineSource(part).value
  })
}

export function inlineContent(source: string, colors?: ColorRange[], pages?: Page[]) {
  const parsed = inlineMarkdown(source)
  const next = document.createElement('div')
  if (parsed) {
    let offset = 0
    for (const paragraph of parsed) {
      const start = paragraph.position?.start.offset ?? offset
      if (start > offset) next.append(source.slice(offset, start))
      next.append(...paragraph.children.map(node => inlineNode(node, source, colors ?? [], pages)))
      offset = paragraph.position?.end.offset ?? source.length
      const contentEnd = paragraph.children.at(-1)?.position?.end.offset ?? offset
      const spacing = source.slice(contentEnd, offset)
      // Markdown drops trailing spaces that still belong to the editable line.
      if (/^[ \t]+$/.test(spacing)) next.append(spacing)
    }
    if (offset < source.length) next.append(source.slice(offset))
  } else if (source) next.append(colors?.length ? coloredText(source, 0, colors) : source)
  if (source.endsWith('\n')) {
    // 即使 WebKit 或 Chromium 调整了光标位置，也要保持最后一个空行可编辑。
    const tail = document.createElement('br')
    tail.dataset.emptyLine = ''
    next.append(tail)
  }
  return next
}

export function styledInlineSource(root: HTMLElement) {
  const { value, boundaries } = inlineSource(root)
  const colors: ColorRange[] = []
  root.querySelectorAll<HTMLElement>('[data-text-color]').forEach(span => {
    const color = span.dataset.textColor
    const offsets = boundaries.get(span)
    const from = offsets?.[0], to = offsets?.at(-1)
    if (isTextColor(color) && from !== undefined && to !== undefined && from < to) colors.push({ from, to, color, ...(span.dataset.textHighlight && { background: true }) })
  })
  return { text: value, colors: colors.length ? colors : undefined }
}

export function inlineSourceOffset(field: HTMLElement, node: Node, offset: number) {
  const { value, boundaries } = inlineSource(field)
  return boundaries.get(node)?.[offset] ?? value.length
}

type Props = {
  pages?: Page[]
  field?: RefObject<BlockField | null>
  source: string
  colors?: ColorRange[]
  label: string
  placeholder: string
  controls?: string
  activeDescendant?: string
  change: (value: string) => void
  onFocus?: (event: FocusEvent<BlockField>) => void
  onKeyDown: (event: KeyboardEvent<BlockField>) => void
  onPaste: (event: ClipboardEvent<BlockField>) => void
  onBlur: (event: FocusEvent<BlockField>) => void
  onCompositionStart: () => void
  onCompositionEnd: () => void
}

export function InlineBlockInput({
  pages, field, source, colors, label, placeholder, controls, activeDescendant, change, onFocus, onKeyDown, onPaste, onBlur,
  onCompositionStart, onCompositionEnd,
}: Props) {
  const own = useRef<HTMLDivElement>(null)
  const composing = useRef(false)

  function commit() {
    if (!composing.current && own.current) change(inlineSource(own.current).value)
  }

  useLayoutEffect(() => {
    if (!field) return
    const element = own.current
    field.current = element
    return () => { if (field.current === element) field.current = null }
  }, [field])

  useLayoutEffect(() => {
    const element = own.current
    if (!element || composing.current) return
    const next = inlineContent(source, colors, pages)
    if (element.innerHTML === next.innerHTML) return
    const focused = document.activeElement === element
    const selection = focused ? readBlockField(element) : undefined
    element.replaceChildren(...next.childNodes)
    if (selection) selectBlockField(element, selection.start, selection.end)
  }, [source, colors, pages])

  return <div ref={own} className="inline-block-input"
    role="textbox" aria-multiline="true" aria-label={label} aria-placeholder={placeholder} data-placeholder={placeholder}
    aria-controls={controls} aria-activedescendant={activeDescendant} contentEditable suppressContentEditableWarning
    onInput={commit} onFocus={onFocus} onKeyDown={onKeyDown} onBlur={onBlur}
    onPaste={event => {
      onPaste(event)
      if (event.defaultPrevented) return
      event.preventDefault()
      const value = event.clipboardData.getData('text/plain')
      document.execCommand('insertText', false, value)
    }}
    onCompositionStart={() => { composing.current = true; onCompositionStart() }}
    onCompositionEnd={() => { composing.current = false; onCompositionEnd(); commit() }} />
}
