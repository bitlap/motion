import { listLayout, normalizeListDepths } from '../blocks/list-layout'
import { block, type Block, type ColorRange, type TextColor } from '../../data/model'
import { inlineContent, inlineSourceOffset, styledInlineSource } from './InlineBlockInput'
import { paintText } from './text-colors'
import { normalizeColumns } from '../blocks/block-layout'

export type TextPoint = { id: string; offset: number }
export type DocumentRange = { anchor: TextPoint; focus: TextPoint }

function leaves(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (node instanceof HTMLElement && node.hasAttribute('data-math-source')) return NodeFilter.FILTER_ACCEPT
      if (node.parentElement?.closest('[data-math-source]')) return NodeFilter.FILTER_REJECT
      if (node instanceof Text) return NodeFilter.FILTER_ACCEPT
      if (node instanceof HTMLBRElement && !node.hasAttribute('data-empty-line')) return NodeFilter.FILTER_ACCEPT
      return NodeFilter.FILTER_SKIP
    },
  })
  const result: Node[] = []
  while (walker.nextNode()) result.push(walker.currentNode)
  return result
}

function leafText(node: Node) {
  return node instanceof Text ? node.data : (node as HTMLElement).dataset.mathSource ?? '\n'
}

export function visibleText(root: HTMLElement) {
  return leaves(root).map(leafText).join('')
}

function visiblePoint(root: HTMLElement, offset: number): [Node, number] {
  if (offset <= 0) return [root, 0]
  if (offset === Infinity) return [root, root.childNodes.length]
  for (const node of leaves(root)) {
    const length = leafText(node).length
    if (node instanceof HTMLElement && offset < length) {
      const parent = node.parentNode!
      return [parent, Array.prototype.indexOf.call(parent.childNodes, node) + Number(offset > length / 2)]
    }
    if (offset < length || offset === length && node instanceof Text) return [node, offset]
    offset -= length
  }
  return [root, root.childNodes.length]
}

export function visibleOffset(root: HTMLElement, node: Node, offset: number) {
  const range = document.createRange()
  range.setStart(root, 0)
  range.setEnd(node, offset)
  const fragment = document.createElement('div')
  fragment.append(range.cloneContents())
  return visibleText(fragment).length
}

export function visibleRange(root: HTMLElement, start: number, end: number) {
  const range = document.createRange()
  range.setStart(...visiblePoint(root, start))
  range.setEnd(...visiblePoint(root, end))
  return range
}

// Keeping one boundary at the root preserves wrappers around a partial link or bold run.
function part(root: HTMLElement, offset: number, before: boolean) {
  const range = document.createRange()
  range.selectNodeContents(root)
  if (before) range.setEnd(...visiblePoint(root, offset))
  else range.setStart(...visiblePoint(root, offset))
  const container = document.createElement('div')
  container.append(range.cloneContents())
  return container
}

export function orderedRange(blocks: Block[], selection: DocumentRange) {
  const a = blocks.findIndex(item => item.id === selection.anchor.id)
  const b = blocks.findIndex(item => item.id === selection.focus.id)
  if (a < 0 || b < 0) return
  const backwards = a > b || a === b && selection.anchor.offset > selection.focus.offset
  return backwards
    ? { first: b, last: a, start: selection.focus.offset, end: selection.anchor.offset }
    : { first: a, last: b, start: selection.anchor.offset, end: selection.focus.offset }
}

function slice(item: Block, from: number, to: number) {
  const content = inlineContent(item.text, item.colors)
  return part(part(content, to, true), from, false)
}

export function copyDocumentRange(blocks: Block[], selection: DocumentRange) {
  const bounds = orderedRange(blocks, selection)
  if (!bounds) return
  const html = document.createElement('div')
  const plain: string[] = []
  const tags: Record<string, string> = { h1: 'h1', h2: 'h2', h3: 'h3', quote: 'blockquote', callout: 'blockquote' }
  const stack: HTMLElement[] = []
  const { numbers } = listLayout(blocks)
  const selectedBlocks = blocks.slice(bounds.first, bounds.last + 1)
  const base = Math.min(...selectedBlocks.map(item => item.indent ?? 0))
  const items = normalizeListDepths(selectedBlocks.map(item => ({ ...item, indent: (item.indent ?? 0) - base || undefined })))
  const { padding } = listLayout(items)
  const nested = items.some(entry => entry.indent)
  items.forEach((item, i, selected) => {
    const content = slice(item, i === 0 ? bounds.start : 0, i === selected.length - 1 ? bounds.end : Infinity)
    const marker = item.kind === 'numbered' ? numbers.get(item.id) + '. ' :
      item.kind === 'todo' ? (item.checked ? '- [x] ' : '- [ ] ') : '- '
    const prefix = nested && padding.has(item.id) ? ' '.repeat(padding.get(item.id)!) + marker : ''
    plain.push(prefix + visibleText(content))
    for (const link of content.querySelectorAll<HTMLAnchorElement>('a[data-link]')) link.setAttribute('href', link.dataset.link!)
    const list = item.kind === 'bullet' || item.kind === 'todo' || item.kind === 'numbered'
    const element = document.createElement(list ? 'li' : tags[item.kind] ?? 'p')
    element.append(...Array.from(content.childNodes))
    if (list) {
      const tag = item.kind === 'numbered' ? 'OL' : 'UL'
      const depth = item.indent ?? 0
      stack.length = Math.min(stack.length, depth + 1)
      if (stack[depth]?.tagName !== tag) {
        const list = document.createElement(tag)
        if (tag === 'OL') list.setAttribute('start', String(numbers.get(item.id)))
        const parent = depth ? stack[depth - 1].lastElementChild! : html
        parent.append(list)
        stack[depth] = list
      }
      if (item.kind === 'todo') {
        const check = document.createElement('input')
        check.type = 'checkbox'
        check.defaultChecked = !!item.checked
        element.prepend(check)
      }
      stack[depth].append(element)
    } else {
      stack.length = 0
      html.append(element)
    }
  })
  return { plain: plain.join('\n'), html: html.innerHTML }
}

export function replaceDocumentRange(blocks: Block[], selection: DocumentRange, inserted: string | Block[] | { paragraphBreak: true }) {
  const range = orderedRange(blocks, selection)
  if (!range) return
  const first = blocks[range.first], last = blocks[range.last]
  const { text: prefix, colors: startColors } = styledInlineSource(part(inlineContent(first.text, first.colors), range.start, true))
  const { text: suffix, colors: endColors } = styledInlineSource(part(inlineContent(last.text, last.colors), range.end, false))
  const replacement: Block[] = []
  let caret: { id: string; offset: number }
  if (typeof inserted === 'string' && inserted !== '\n' && inserted.includes('\n')) {
    const lines = inserted.split(/\r?\n/)
    const start = prefix + lines[0]
    const end = lines.at(-1)!
    replacement.push({ ...first, text: start, colors: startColors })
    for (const line of lines.slice(1, -1)) replacement.push({ ...block('text', line), column: first.column })
    const tail = { ...last, id: first.id === last.id ? block().id : last.id, text: end + suffix,
      colors: endColors?.map(range => ({ ...range, from: range.from + end.length, to: range.to + end.length })) }
    replacement.push(tail)
    caret = { id: tail.id, offset: end.length }
  } else if (typeof inserted === 'object' && 'paragraphBreak' in inserted) {
    const continuation = first.kind === 'numbered' || first.kind === 'bullet' || first.kind === 'todo' ? first.kind : 'text'
    const tail = { ...block(continuation, suffix), indent: first.indent, column: first.column, colors: endColors, color: last.color }
    replacement.push({ ...first, text: prefix, colors: startColors }, tail)
    caret = { id: tail.id, offset: 0 }
  } else if (typeof inserted === 'string' || inserted.length === 1 && inserted[0].kind === 'text' && !inserted[0].column) {
    const text = typeof inserted === 'string' ? inserted : inserted[0].text
    const offset = prefix.length + text.length
    const pasted = typeof inserted === 'string' ? undefined : inserted[0]
    const color = first.color === last.color && (!pasted?.color || pasted.color === first.color) ? first.color : undefined
    let colors: ColorRange[] | undefined
    function appendColors(at: number, length: number, base: TextColor | undefined, ranges: ColorRange[] = []) {
      if (base && base !== color) colors = paintText(colors, at, at + length, base)
      for (const range of ranges) colors = paintText(colors, range.from + at, range.to + at, range.color, range.background)
    }
    appendColors(0, prefix.length, first.color, startColors)
    appendColors(prefix.length, text.length, pasted?.color ?? first.color, pasted?.colors)
    appendColors(offset, suffix.length, last.color, endColors)
    replacement.push({ ...first, text: prefix + text + suffix, color, colors })
    caret = { id: first.id, offset }
  } else {
    if (prefix) replacement.push({ ...first, text: prefix, colors: startColors })
    replacement.push(...inserted.map(item => ({ ...item, column: first.column ?? item.column })))
    const tail = { ...last, id: first.id === last.id ? block().id : last.id, text: suffix, colors: endColors }
    if (suffix || !replacement.length || !['text', 'h1', 'h2', 'h3', 'bullet', 'numbered', 'quote', 'callout', 'todo'].includes(replacement.at(-1)!.kind)) {
      replacement.push(tail)
      caret = { id: tail.id, offset: 0 }
    } else {
      const item = replacement.at(-1)!
      caret = { id: item.id, offset: item.text.length }
    }
  }
  return { blocks: normalizeColumns([...blocks.slice(0, range.first), ...replacement, ...blocks.slice(range.last + 1)]), caret }
}

export function formatDocumentRange(blocks: Block[], selection: DocumentRange, marker: string) {
  const bounds = orderedRange(blocks, selection)
  if (!bounds) return blocks
  const tag = marker === '**' ? 'strong' : marker === '*' ? 'em' : marker === '~~' ? 'del' : marker === '<u>' ? 'u' : 'code'
  const fragments = blocks.slice(bounds.first, bounds.last + 1).map((item, index, list) => {
    const start = index === 0 ? bounds.start : 0
    const end = index === list.length - 1 ? bounds.end : Infinity
    const original = inlineContent(item.text, item.colors)
    return { item, before: part(original, start, true), selected: slice(item, start, end), after: part(original, end, false) }
  })
  const allMarked = fragments.every(({ selected }) => leaves(selected).every(node => !node.textContent?.trim() || !!node.parentElement?.closest(tag)))
  const modified = fragments.map(({ item, before, selected, after }) => {
    if (!visibleText(selected).trim()) return item
    const clear = marker === 'clear'
    const fullSelection = !visibleText(before) && !visibleText(after)
    selected.querySelectorAll(clear ? 'strong,em,u,del,code,a,span[data-text-color]' : tag).forEach(el => el.replaceWith(...el.childNodes))
    if (!clear && !allMarked) {
      // Markdown delimiters immediately around <u> are literal inside words.
      // Keep HTML on the outside and decorate its contents instead.
      function wrap(container: Element) {
        if (container.querySelector('u')) {
          for (const child of Array.from(container.childNodes)) {
            if (child instanceof Element && (child.matches('u') || child.querySelector('u'))) wrap(child)
            else if (child.textContent) {
              const mark = document.createElement(tag)
              child.replaceWith(mark)
              mark.append(child)
            }
          }
        } else {
          const mark = document.createElement(tag)
          mark.append(...Array.from(container.childNodes))
          container.append(mark)
        }
      }
      wrap(selected)
    }
    before.append(...Array.from(selected.childNodes), ...Array.from(after.childNodes))
    // A clipped highlight may leave two adjacent halves of an existing formatting run.
    for (const element of Array.from(before.querySelectorAll('strong,em,code,u,del'))) {
      const next = element.nextSibling
      if (next instanceof HTMLElement && next.tagName === element.tagName) {
        element.append(...Array.from(next.childNodes))
        next.remove()
      }
    }
    const whole = marker === 'clear' && fullSelection
    return { ...item, ...styledInlineSource(before), ...(whole && { color: undefined, background: undefined }) }
  })
  return [...blocks.slice(0, bounds.first), ...modified, ...blocks.slice(bounds.last + 1)]
}

export function colorDocumentRange(blocks: Block[], selection: DocumentRange, color?: TextColor, background = false) {
  const bounds = orderedRange(blocks, selection)
  if (!bounds) return blocks
  return blocks.map((item, index) => {
    if (index < bounds.first || index > bounds.last) return item
    const root = inlineContent(item.text)
    const range = visibleRange(root, index === bounds.first ? bounds.start : 0, index === bounds.last ? bounds.end : Infinity)
    const from = inlineSourceOffset(root, range.startContainer, range.startOffset)
    const to = inlineSourceOffset(root, range.endContainer, range.endOffset)
    return from < to ? { ...item, colors: paintText(item.colors, from, to, color, background) } : item
  })
}
