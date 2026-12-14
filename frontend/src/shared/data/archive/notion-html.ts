import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { isTextColor, type FieldKind, type TextColor } from '../model'
import { isEmojiIcon } from '../../ui/icons'

type Element = DefaultTreeAdapterMap['element']
type Node = DefaultTreeAdapterMap['node']
type Style = { text: string; color: TextColor; background: boolean; inline: boolean }
type Anchor = { text: string; image?: string; divider?: boolean }
export type Layout = {
  icon?: `emoji:${string}` | `image:${string}`
  iconPath?: string
  coverUrl?: string
  mono?: boolean
  properties: Map<string, FieldKind>
  columns: Anchor[][][]
  bookmarks: Map<string, string>
  summaries: Set<string>
  styles: Style[]
  codes: string[]
}

const attr = (node: Element, name: string) => node.attrs.find(a => a.name === name)?.value ?? ''
const classes = (node: Element) => attr(node, 'class').split(/\s+/)
const children = (node: Node) => 'childNodes' in node ? node.childNodes : []
const elements = (node: Node) => children(node).filter((n): n is Element => 'tagName' in n)
function text(node: Node): string {
  if (node.nodeName === '#text' && 'value' in node) return node.value
  if (node.nodeName === 'br') return '\n'
  if (['script','style','template'].includes(node.nodeName)) return ''
  return children(node).map(text).join('')
}
function* walk(node: Node): Generator<Element> {
  for (const child of elements(node)) {
    if (['script','style','template'].includes(child.tagName)) continue
    yield child
    yield* walk(child)
  }
}
export const comparable = (value: string) => value.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '')
const colorAliases: Record<string, TextColor> = { teal: 'green', yellow: 'orange', brown: 'orange', pink: 'red' }

// Never mount exported HTML, run its scripts, or fetch images during inspection.
export function notionLayout(html: string): Layout {
  const layout: Layout = { properties: new Map(), columns: [], bookmarks: new Map(), summaries: new Set(), styles: [], codes: [] }
  const root = parse(html)
  for (const node of walk(root)) {
    const names = classes(node)
    if (node.tagName === 'tr' && names.includes('property-row')) {
      const name = elements(node).find(child => child.tagName === 'th')
      const kind = names.find(value => value.startsWith('property-row-'))?.slice('property-row-'.length)
      if (name && (kind === 'select' || kind === 'multi_select' || kind === 'number' || kind === 'person' || kind === 'date' || kind === 'url')) {
        layout.properties.set(text(name).trim(), kind)
      }
    }
    if (node.tagName === 'article' && names.includes('mono')) layout.mono = true
    if (node.tagName === 'img' && names.includes('page-cover-image')) {
      const src = attr(node, 'src')
      if (/^https:\/\/app\.notion\.com\/images\/page-cover\/[\w.-]+$/i.test(src)) layout.coverUrl = src
    }
    if (names.includes('page-header-icon') || names.includes('page-header-icon-with-cover')) {
      const icon = 'emoji:' + text(node).trim()
      if (isEmojiIcon(icon)) layout.icon = icon
      const image = [...walk(node)].find(n => n.tagName === 'img')
      if (image) {
        const path = attr(image, 'src')
        if (!/^([a-z]+:|\/)/i.test(path)) {
          try { layout.iconPath = decodeURIComponent(path) } catch { /* malformed icon path */ }
        }
      }
    }
    if (node.tagName === 'summary') layout.summaries.add(comparable(text(node)))
    if (node.tagName === 'pre') layout.codes.push(text(node))
    if (names.includes('bookmark')) {
      const description = [...walk(node)].find(n => classes(n).includes('bookmark-description'))
      try { layout.bookmarks.set(new URL(attr(node, 'href')).href, description ? text(description).slice(0, 600) : '') } catch { /* non-web link */ }
    }
    if (names.includes('column-list')) {
      const columns = [...walk(node)].filter(n => classes(n).includes('column'))
      if (columns.length < 2 || columns.length > 4) continue
      layout.columns.push(columns.map(column => {
        const entries: Anchor[] = []
        for (const child of elements(column)) {
          const item = child.tagName === 'div' && !attr(child, 'id') ? elements(child).find(n => !['script', 'link', 'style'].includes(n.tagName)) : child
          if (!item || item.tagName === 'script') continue
          if (item.tagName === 'hr') { entries.push({ divider: true, text: '' }); continue }
          if (classes(item).includes('image')) {
            const image = [...walk(item)].find(n => n.tagName === 'img')
            if (image) {
              try { entries.push({ image: decodeURIComponent(attr(image, 'src')), text: '' }) } catch { /* malformed export */ }
            }
            continue
          }
          const label = comparable(text(item))
          if (label) entries.push({ text: label })
        }
        return entries
      }))
    }
    for (const name of names) {
      const match = /^(block-color-|highlight-)([a-z]+)(_background)?$/.exec(name)
      if (!match) continue
      const color = colorAliases[match[2]] ?? match[2]
      const content = text(node).trim()
      if (isTextColor(color) && content) layout.styles.push({ text: content, color, background: !!match[3], inline: match[1] === 'highlight-' })
    }
  }
  return layout
}
