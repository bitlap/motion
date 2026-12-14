import type { BlockContent, List, ListItem, Paragraph, PhrasingContent, RootContent, Table } from 'mdast'
import { gfmToMarkdown } from 'mdast-util-gfm'
import { toMarkdown } from 'mdast-util-to-markdown'
import { block, type Asset, type Block, type Page } from '../../data/model'
import { pastedMarkdownBlocks } from './markdown-input'
import { readClipboardSection } from '../sections/section-clipboard'

type Clipboard = Pick<DataTransfer, 'getData'>
type References = { assets: Record<string, Asset>; pages: Pick<Page, 'id'>[] }
type LinkContext = { base?: string; references?: References }
const markdownOptions = { extensions: [gfmToMarkdown()], bullet: '-' as const, fences: true }
const containers = 'address,article,aside,blockquote,div,dl,dt,dd,figure,figcaption,footer,header,h1,h2,h3,h4,h5,h6,hr,li,main,ol,p,pre,section,table,ul'
const paragraph = (children: PhrasingContent[]): Paragraph => ({ type: 'paragraph', children })
const markdown = (node: RootContent) => toMarkdown(node, markdownOptions).trimEnd()

function omit(element: Element) {
  return element.matches('script,style,template,noscript,iframe,object,svg,head,meta,title,link,[hidden]') ||
    element instanceof HTMLElement && (element.style.display === 'none' || /mso-list:\s*Ignore/i.test(element.getAttribute('style') ?? ''))
}

function linkTarget(href: string | null, links: LinkContext) {
  if (!href) return
  if (/^motion-page:[\w-]+#[\w-]+$/.test(href)) return href
  const local = /^motion-(page|asset):([\w-]+)$/.exec(href)
  if (local) {
    const [, kind, id] = local
    const found = kind === 'page' ? links.references?.pages.some(page => page.id === id)
      : links.references && Object.hasOwn(links.references.assets, id)
    return found ? href : undefined
  }
  try {
    const url = new URL(href, links.base)
    if (['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol)) return url.href
  } catch { /* Relative links need the source document's URL. */ }
}

function inlineNodes(parent: Node, links: LinkContext): PhrasingContent[] {
  return Array.from(parent.childNodes).flatMap(node => inlineNode(node, links))
}

function inlineNode(node: Node, links: LinkContext): PhrasingContent[] {
  if (node.nodeType === Node.TEXT_NODE) return [{ type: 'text', value: (node.textContent ?? '').replace(/[\t\r\n ]+/g, ' ') }]
  if (!(node instanceof HTMLElement) || omit(node)) return []
  const tag = node.localName
  if (tag === 'br') return [{ type: 'break' }]
  if (tag === 'img') {
    const attached = clipboardImages.get(node)
    if (attached?.asset) return [{ type: 'image', url: 'motion-asset:' + attached.asset, alt: node.getAttribute('alt') || attached.text }]
    const alt = node.getAttribute('alt') || ''
    const url = linkTarget(node.getAttribute('src'), links)
    return url && /^(https?:|motion-asset:)/.test(url) ? [{ type: 'image', url, alt }] : [{ type: 'text', value: alt }]
  }
  if (tag === 'code') return [{ type: 'inlineCode', value: node.textContent ?? '' }]
  let children = inlineNodes(node, links)
  if (!children.length) return []
  if (tag === 'a') {
    const url = linkTarget(node.getAttribute('href'), links)
    if (url) children = [{ type: 'link', url, children }]
  }
  const weight = node.style.fontWeight
  if (weight === 'bold' || Number(weight) >= 600 || (!weight && (tag === 'strong' || tag === 'b'))) children = [{ type: 'strong', children }]
  if (node.style.fontStyle === 'italic' || tag === 'em' || tag === 'i') children = [{ type: 'emphasis', children }]
  if (['s','strike','del'].includes(tag) || node.style.textDecoration.includes('line-through')) children = [{ type: 'delete', children }]
  if (tag === 'u' || node.style.textDecoration.includes('underline')) {
    children = [{ type: 'html', value: '<u>' }, ...children, { type: 'html', value: '</u>' }]
  }
  return children
}

function listNode(element: HTMLElement, links: LinkContext): List {
  const ordered = element.localName === 'ol'
  const children: ListItem[] = Array.from(element.children).filter(item => item.localName === 'li').map(item => {
    const children = flowNodes(item, links)
    const check = item.querySelector<HTMLInputElement>(':scope > input[type=checkbox], :scope > label > input[type=checkbox]')
    return { type: 'listItem', spread: false, ...(check && { checked: check.checked }), children }
  })
  return { type: 'list', ordered, start: ordered ? (element as HTMLOListElement).start : null, spread: false, children }
}

function tableNode(element: HTMLTableElement, links: LinkContext): Table {
  return { type: 'table', children: Array.from(element.rows, row => ({
    type: 'tableRow', children: Array.from(row.cells, cell => ({
      type: 'tableCell', children: inlineNodes(cell, links),
    })),
  })) }
}

function flowNodes(parent: Node, links: LinkContext): BlockContent[] {
  const result: BlockContent[] = []
  // HTML fragments often mix loose inline nodes with paragraphs or wrapper divs.
  let run: PhrasingContent[] = []
  const flush = () => {
    if (run.some(child => child.type !== 'text' || child.value.trim())) result.push(paragraph(run))
    run = []
  }
  for (const node of parent.childNodes) {
    if (node instanceof Element && omit(node)) continue
    if (!(node instanceof HTMLElement) || (!node.matches(containers) && !node.querySelector(containers))) {
      run.push(...inlineNode(node, links))
      continue
    }
    flush()
    const tag = node.localName
    const heading = /^h([1-6])$/.exec(tag) ?? /(?:^|\s)MsoHeading([1-6])(?:\s|$)/i.exec(node.className)
    if (heading) {
      result.push({ type: 'heading', depth: Math.min(Number(heading[1]), 3) as 1 | 2 | 3, children: inlineNodes(node, links) })
    } else if (node instanceof HTMLTableElement) {
      const table = tableNode(node, links)
      if (table.children.some(row => row.children.length)) result.push(table)
    } else if (tag === 'ul' || tag === 'ol') {
      result.push(listNode(node, links))
    } else if (tag === 'pre') {
      const language = node.querySelector('code')?.className.match(/(?:^|\s)(?:language|lang)-([\w.+#-]+)/)?.[1]
      result.push({ type: 'code', value: node.textContent ?? '', lang: language })
    } else if (tag === 'blockquote') {
      result.push({ type: 'blockquote', children: flowNodes(node, links) })
    } else if (tag === 'hr') {
      result.push({ type: 'thematicBreak' })
    } else if (tag === 'p') {
      const children = inlineNodes(node, links)
      const marker = Array.from(node.querySelectorAll('[style]')).find(child => /mso-list:\s*Ignore/i.test(child.getAttribute('style')!))
      if (marker) {
        const order = /^\s*(\d+)[.)]/.exec(marker.textContent ?? '')
        result.push({ type: 'list', ordered: !!order, start: order ? Number(order[1]) : null,
          children: [{ type: 'listItem', children: [paragraph(children)] }] })
      } else result.push(paragraph(children))
    } else {
      result.push(...flowNodes(node, links))
    }
  }
  flush()
  return result
}

function toBlocks(node: RootContent): Block[] {
  if (node.type === 'paragraph') {
    const content = node.children.filter(child => child.type !== 'text' || child.value.trim())
    const image = content[0]
    if (content.length === 1 && image?.type === 'image' && image.url.startsWith('motion-asset:')) {
      return [{ ...block('image', image.alt || ''), asset: image.url.slice('motion-asset:'.length) }]
    }
    return [block('text', markdown(node))]
  }
  if (node.type === 'heading') return [block((['h1','h2','h3'] as const)[node.depth - 1], markdown(paragraph(node.children)))]
  if (node.type === 'code') return [{ ...block('code', node.value), extra: node.lang || '' }]
  if (node.type === 'thematicBreak') return [block('divider')]
  const source = markdown(node)
  const converted = pastedMarkdownBlocks(source)
  return converted.length ? converted.map(item => ({ ...block(), ...item })) : [block('markdown', source)]
}

const clipboardImages = new WeakMap<HTMLElement, Block>()

function clipboardFragment(html: string, references?: References) {
  // Parsing into a detached template keeps scripts and external resources inert.
  const template = document.createElement('template')
  template.innerHTML = html.replace(/^Version:\s*\d[^<]*/i, '')
  const base = linkTarget(template.content.querySelector('base')?.getAttribute('href') ?? /^SourceURL:(\S+)/im.exec(html)?.[1] ?? null, {})
  return { content: template.content, links: { base, references } }
}

export function pastedFilesWithHtml(html: string, files: Block[]): Block[] {
  if (!html) return files
  const { content, links } = clipboardFragment(html)
  const text = content.textContent?.trim()
  if (!text || files.some(file => file.text === text)) return files

  const images = Array.from(content.querySelectorAll('img'))
  const available = files.filter(file => file.kind === 'image' && file.asset)
  const used = new Set<Block>()
  for (const image of images) {
    const name = (image.getAttribute('src') ?? '').split(/[?#]/)[0].split('/').pop()
    const match = available.find(file => !used.has(file) && (file.text === name || file.text === image.alt))
    if (match) {
      clipboardImages.set(image, match)
      used.add(match)
    }
  }
  const unmatched = images.filter(image => !clipboardImages.has(image))
  const remaining = available.filter(file => !used.has(file))
  if (unmatched.length === remaining.length) unmatched.forEach((image, index) => {
    clipboardImages.set(image, remaining[index])
    used.add(remaining[index])
  })
  return [...flowNodes(content, links).flatMap(toBlocks), ...files.filter(file => !used.has(file))]
}

export function clipboardBlocks(data: Clipboard, plainOnly = false, context?: References): Block[] {
  if (plainOnly) return []
  const html = data.getData('text/html')
  const plain = data.getData('text/plain')
  if (html) {
    const section = context && readClipboardSection(data, context)
    if (section?.length) return section
    const { content, links } = clipboardFragment(html, context)
    const nodes = flowNodes(content, links)
    const only = nodes[0]
    // Unstyled HTML wrappers are often supplied for plain Markdown source.
    if (nodes.length && !(plain && nodes.length === 1 && only.type === 'paragraph' && only.children.every(child => child.type === 'text'))) {
      return nodes.flatMap(toBlocks)
    }
  }
  return pastedMarkdownBlocks(plain).map(item => ({ ...block(), ...item }))
}
