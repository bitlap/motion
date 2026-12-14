import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { columnAt } from '../../editor/blocks/block-layout'
import { bookmarkLink } from '../bookmark'
import { block, key, type Asset, type Block, type Page } from '../model'
import { comparable, type Layout } from './notion-html'
import { isEmojiIcon } from '../../ui/icons'

const parser = unified().use(remarkParse).use(remarkGfm)
const stripLinks = (text: string) => text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
const signature = (text: string) => comparable(stripLinks(text))

function splitList(item: Block, layout?: Layout) {
  if (item.kind !== 'markdown' || !/^(?:[-+*] |\d+\. )/.test(item.text)) return [item]
  const { children } = parser.parse(item.text)
  const list = children[0]
  if (children.length !== 1 || list.type !== 'list') return [item]
  const entries = list.children.map((entry, i) => {
    const raw = item.text.slice(entry.position!.start.offset, entry.position!.end.offset)
    const prefix = raw.match(/^(\s*(?:[-+*]|\d+\.)[ \t]+)/)?.[1]
    if (!prefix) return item
    const text = raw.split('\n').map(line => line.slice(0, prefix.length).trim() ? line : line.slice(prefix.length)).join('\n').trimEnd()
      .replace(/^(?:[-+*]|\d+\.)[ \t]+/, '')
    const summary = signature(text.split('\n')[0])
    const id = i === 0 ? item.id : key()
    if (entry.checked != null && entry.children.length > 1) return { ...block('markdown', raw), id }
    if (entry.checked != null) return { ...block('todo', text.replace(/^\[[xX ]\]\s*/, '')), id, checked: entry.checked }
    if (summary && layout?.summaries.has(summary)) return { ...block('markdown', text), id, disclosure: true }
    if (text.includes('\n')) return { ...block('markdown', raw), id }
    return { ...block(list.ordered ? 'numbered' : 'bullet', text), id,
      ...(list.ordered && i === 0 && list.start && { extra: String(list.start) }) }
  })
  if (entries.includes(item)) return [item]
  return entries.some(e => e.kind === 'todo' || e.disclosure) || layout?.columns.length ? entries : [item]
}

function recoverCode(items: Block[], layout: Layout) {
  for (const code of layout.codes) {
    // Notion can wrap code containing literal triple backticks in a triple fence.
    // Only join a run if its entire contents match apart from fence lines.
    const plain = (s: string) => s.replace(/^`{3,}[^\n]*$/gm, '').replace(/\n+/g, '\n').trim()
    if (!/^`{3}/m.test(code)) continue
    const first = items.findIndex(item => item.kind === 'code' && item.text.includes('```') && code.startsWith(item.text))
    if (first < 0) continue
    for (let end = first + 1; end < Math.min(items.length, first + 40); end++) {
      const run = items.slice(first, end + 1)
      if (run.some(item => !['code', 'text', 'markdown'].includes(item.kind) || item.asset || item.target)) break
      if (plain(run.map(b => b.text).join('\n')) !== plain(code)) continue
      if (items[end + 1]?.kind === 'code' && !items[end + 1].text && !items[end + 1].extra) end++
      items.splice(first, end - first + 1, { ...items[first], text: code })
      break
    }
  }
}

function applyColumns(items: Block[], layout: Layout) {
  for (const columns of layout.columns) {
    const pattern = columns.flatMap((entries, index) => entries.map(anchor => ({ anchor, index })))
    if (!pattern.length) continue
    const starts = items.flatMap((item, offset) => {
      if (item.column || offset + pattern.length > items.length) return []
      const matches = pattern.every(({ anchor }, n) => {
        const candidate = items[offset + n]
        if (candidate.column) return false
        if (anchor.image) return candidate.asset === anchor.image
        if (anchor.divider) return candidate.kind === 'divider'
        const plain = candidate.kind === 'markdown' ? candidate.text.replace(/^\s*\d+\.\s+/gm, '') : candidate.text
        return signature(plain) === anchor.text
      })
      return matches ? [offset] : []
    })
    if (starts.length !== 1) continue
    const group = key()
    const offset = starts[0]
    let cursor = 0
    const row = columns.flatMap((entries, index) => (entries.length ? entries.map(() => items[offset + cursor++]) : [block()])
      .map(item => ({ ...item, column: columnAt(group, index) })))
    items.splice(offset, pattern.length, ...row)
  }
}

export function restoreStyles(items: Block[], layout: Layout, protectedBlocks: Set<Block>) {
  for (const style of layout.styles) {
    const matching = items.filter(item => item.kind !== 'code' && item.kind !== 'database' &&
      (style.inline ? item.text.includes(style.text) : signature(item.text) === comparable(style.text)))
    if (!style.text.trim() || matching.length !== 1 || protectedBlocks.has(matching[0])) continue
    const item = matching[0]
    if (style.inline) {
      const from = item.text.indexOf(style.text)
      const to = from + style.text.length
      if (from !== item.text.lastIndexOf(style.text) || item.colors?.some(r => from < r.to && r.from < to)) continue
      item.colors = [...(item.colors ?? []), { from, to, color: style.color, background: style.background }].sort((a, b) => a.from - b.from)
    } else if (style.background) item.background ??= style.color
    else item.color ??= style.color
  }
}

// Notion also puts standalone cards, embedded databases and toggle lists
// inside ordinary list items. Use the Markdown tree to skip literal examples.
function nestedEntries(item: Block, layout: Layout | undefined, databases: Map<string, Page>, parent: string) {
  if (item.kind !== 'markdown' || !/^[-*] /.test(item.text)) return [item]
  const ranges: { start: number; end: number; item: Block }[] = []
  function visit(node: import('mdast').Root | import('mdast').RootContent) {
    if (node.type === 'listItem' && node.position && node.position.start.column > 1) {
      const start = node.position.start.offset!
      const end = node.position.end.offset!
      const raw = item.text.slice(start, end)
      const summary = raw.split('\n')[0].replace(/^[-*] /, '')
      if (layout?.summaries.has(signature(summary))) {
        const indent = node.position.start.column + 1
        const body = raw.split('\n').slice(1).map(line => line.slice(0, indent).trim() ? line : line.slice(indent)).join('\n')
        ranges.push({ start, end, item: { ...block('markdown', summary + '\n\n' + body), disclosure: true } })
        return
      }
    }
    if (node.type === 'paragraph' && node.position && node.children.length === 1 && node.children[0].type === 'link') {
      const { start, end } = node.position
      const text = item.text.slice(start.offset!, end.offset!)
      const target = node.children[0].url.replace(/^motion-page:/, '')
      const source = databases.get(target)
      const link = bookmarkLink(text)
      const description = link && layout?.bookmarks.get(link.url.href)
      if (source?.database && source.parentId === parent) {
        const { view, groupField } = source.database
        ranges.push({ start: start.offset!, end: end.offset!, item: { ...block('database'), target, databaseView: { view, groupField } } })
      } else if (description !== undefined) {
        ranges.push({ start: start.offset!, end: end.offset!, item: { ...block('text', text), bookmark: { description } } })
      }
    }
    if ('children' in node) for (const child of node.children) visit(child)
  }
  visit(parser.parse(item.text))
  if (!ranges.length) return [item]
  const result: Block[] = []
  let offset = 0
  function pushText(end: number) {
    const fragment = item.text.slice(offset, end).trim()
    if (fragment) result.push(block('markdown', fragment))
  }
  for (const entry of ranges) {
    pushText(entry.start)
    result.push(entry.item)
    offset = entry.end
  }
  pushText(item.text.length)
  result[0].id = item.id
  return result
}

export function upgradeBlocks(page: Page, assets: Record<string, Asset>, databases: Map<string, Page>, layout?: Layout) {
  const items: Block[] = []
  for (let index = 0; index < page.blocks.length; index++) {
    const item = { ...page.blocks[index] }
    if (item.kind === 'markdown' && /^<aside>\s*/.test(item.text)) {
      const end = page.blocks.findIndex((other, n) => n >= index && other.kind === 'markdown' && /<\/aside>\s*$/.test(other.text))
      if (end >= index && page.blocks.slice(index, end + 1).every(b => ['text','markdown'].includes(b.kind))) {
        let text = page.blocks.slice(index, end + 1).map(b => b.text).join('\n\n').replace(/^<aside>\s*/, '').replace(/<\/aside>\s*$/, '').trim()
        const icon = 'emoji:' + text.split(/\s/)[0]
        if (isEmojiIcon(icon)) { item.calloutIcon = icon; text = text.slice(icon.length - 6).trimStart() }
        items.push({ ...item, kind: 'callout', text })
        index = end
        continue
      }
    }
    if (item.kind === 'text') {
      const asset = /^\[([^\n]*)\]\(motion-asset:([a-f0-9]{64})\)$/.exec(item.text)
      if (asset && assets[asset[2]]?.type.startsWith('image/')) {
        items.push({ ...item, kind: 'image', asset: asset[2], text: asset[1] })
        continue
      }
      const target = /^\[[^\n]*\]\(motion-page:(notion-[\w-]+)\)$/.exec(item.text)?.[1]
      const source = target && databases.get(target)
      if (source && source.parentId === page.id && source.database) {
        const { view, groupField } = source.database
        items.push({ ...item, kind: 'database', target, text: '', databaseView: { view, groupField } })
        continue
      }
      const link = bookmarkLink(item.text)
      const description = link && layout?.bookmarks.get(link.url.href)
      if (description !== undefined) item.bookmark = { description }
    }
    if (item.kind === 'code' && layout) {
      const plain = item.text.replace(/\[(https?:\/\/[^\]]+)\]\(\1\)/g, '$1')
      if (layout.codes.includes(plain)) item.text = plain
    }
    const nested = nestedEntries(item, layout, databases, page.id)
    items.push(...(nested[0] === item ? splitList(item, layout) : nested))
  }
  if (layout) {
    recoverCode(items, layout)
    applyColumns(items, layout)
  }
  return items
}
