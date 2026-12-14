import { blocksMarkdown } from '../../data/archive/archive'
import { boardText } from '../../data/board'
import { block, blockAssetIds, key, titleOf, type Block, type Page, type Workspace } from '../../data/model'
import { blockMarkdownSource } from '../../sheet/sheet'
import { translate } from '../../i18n/locale'
import { pastedMarkdownBlocks } from '../text/markdown-input'

type Context = Pick<Workspace, 'assets' | 'pages'>
type Destination = { assets: Context['assets']; pages: Pick<Page, 'id'>[] }
type SectionCopy = { token: string; blocks: Block[]; assetIds: Set<string>; pageIds: Set<string>; markdown: string }
let lastCopy: SectionCopy | undefined

export function prepareSectionCopy(items: Block[], context: Context): SectionCopy {
  const blocks = structuredClone(items)
  // The enclosing column belongs to the source document; only splits inside the selection travel.
  if (blocks[0]?.column) for (const item of blocks) delete item.column
  const pageIds = new Set<string>()
  function externalText(source: string) {
    for (const match of source.matchAll(/motion-page:([\w-]+)/g)) pageIds.add(match[1])
    return source.replace(/!?\[([^\]]*)\]\(motion-(?:asset|page):[\w-]+\)/g, '$1')
  }
  const portable = blocks.map(item => {
    if (item.target) pageIds.add(item.target)
    if (item.kind === 'code') return item
    if (item.kind === 'reference' && item.target) {
      const source = context.pages.find(page => page.id === item.target)
      const original = source?.blocks.find(block => block.id === item.targetBlock)
      return block('quote', externalText(original?.text || titleOf(source)))
    }
    if (item.kind === 'page' || item.kind === 'database') return block('text', titleOf(context.pages.find(page => page.id === item.target)))
    if (item.asset) return block('text', [item.text || context.assets[item.asset]?.name, item.imageCaption].filter(Boolean).join('\n'))
    if (item.kind === 'board') return block('text', boardText(item.board) || translate('画板'))
    return { ...item, sheetData: undefined, text: externalText(blockMarkdownSource(item)), extra: item.extra && externalText(item.extra) }
  })
  // External Markdown readers have no access to local Motion assets or pages.
  const markdown = blocksMarkdown(portable, context)
  return { token: key(), blocks, assetIds: blockAssetIds(blocks.filter(item => item.kind !== 'code')), pageIds, markdown }
}

export function pasteSectionCopy(copy: SectionCopy, destination?: Destination): Block[] {
  const available = new Set(destination?.pages.map(page => page.id))
  if (![...copy.pageIds].every(id => available.has(id)) || ![...copy.assetIds].every(id => destination && Object.hasOwn(destination.assets, id))) {
    return pastedMarkdownBlocks(copy.markdown).map(item => ({ ...block(), ...item }))
  }
  const groups = new Map<string, string>()
  return structuredClone(copy.blocks).map(item => {
    item.id = key()
    if (item.column) {
      const original = item.column.group
      const group = groups.get(original) ?? key()
      groups.set(original, group)
      item.column = { ...item.column, group }
    }
    return item
  })
}

export function readClipboardSection(data: Pick<DataTransfer, 'getData'>, destination?: Destination): Block[] | undefined {
  const html = data.getData('text/html')
  const token = /\bid=["']motion-section-([\da-f-]+)["']/i.exec(html)?.[1]
  if (!token) return
  if (lastCopy?.token === token) return pasteSectionCopy(lastCopy, destination)
  // Across windows and app launches, only the portable representation is available.
  const markdown = pastedMarkdownBlocks(data.getData('text/plain'))
  if (markdown.length) return markdown.map(item => ({ ...block(), ...item }))
}

export async function writeSectionClipboard(blocks: Block[], context: Context) {
  const copy = prepareSectionCopy(blocks, context)
  const wrapper = document.createElement('div')
  wrapper.id = 'motion-section-' + copy.token
  for (const line of copy.markdown.split('\n')) {
    const paragraph = document.createElement('div')
    paragraph.textContent = line
    if (!line) paragraph.append(document.createElement('br'))
    wrapper.append(paragraph)
  }
  const html = wrapper.outerHTML
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob([copy.markdown], { type: 'text/plain' }),
        'text/html': new Blob([html], { type: 'text/html' }),
      })])
      lastCopy = copy
      return
    } catch { /* Some desktop webviews only expose clipboard data during a copy event. */ }
  }
  const transfer = (event: ClipboardEvent) => {
    if (!event.clipboardData) return
    event.preventDefault()
    event.stopImmediatePropagation()
    event.clipboardData.setData('text/plain', copy.markdown)
    event.clipboardData.setData('text/html', html)
  }
  document.addEventListener('copy', transfer, true)
  try {
    if (!document.execCommand('copy')) throw new Error(translate('无法复制内容'))
    lastCopy = copy
  } finally { document.removeEventListener('copy', transfer, true) }
}
