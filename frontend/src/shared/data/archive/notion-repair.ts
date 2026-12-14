import { key, now, revisePage, type Asset, type Block, type Database, type FieldKind, type Page, type Workspace } from '../model'
import { restoreStyles, upgradeBlocks } from './notion-blocks'
import type { Layout } from './notion-html'

export type NotionHints = {
  fullWidth?: boolean; smallText?: boolean; mono?: boolean
  board?: boolean; fields?: Record<string, { kind: FieldKind; options?: string[] }>
}
export type NotionSource = {
  blankRows?: Map<string, number[]>
  pages: Page[]; assets: Record<string, Asset>; layouts?: Map<string, Layout>; hints?: Map<string, NotionHints>
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const blockKey = ({ id: _, ...value }: Block) => JSON.stringify(value)
const normalize = (value: string) => value.replace(/\s+/g, ' ').trim()
function dateValue(text: string) {
  const match = /^([A-Za-z]+) (\d{1,2}), (\d{4})$/.exec(text)
  if (!match) return text
  const month = 'January February March April May June July August September October November December'.split(' ').indexOf(match[1]) + 1
  return month ? [match[3], String(month).padStart(2, '0'), match[2].padStart(2, '0')].join('-') : text
}

function upgradeDatabase(db: Database, hints?: NotionHints): Database {
  const rows = db.rows.map(row => ({ ...row, values: { ...row.values } }))
  const fields = db.fields.map(field => {
    const hint = hints?.fields?.[field.name]
    if (!hint?.kind) return field
    const kind = hint.kind
    const values = rows.map(row => String(row.values[field.id] ?? '')).filter(Boolean)
    if (kind === 'date') {
      if (!values.every(s => /^\d{4}-\d{2}-\d{2}$/.test(dateValue(s)))) return field
      for (const row of rows) if (row.values[field.id]) row.values[field.id] = dateValue(String(row.values[field.id]))
    }
    if (kind === 'number' && !values.every(v => /^-?\d+(\.\d+)?$/.test(v))) return field
    if (kind === 'select' || kind === 'multi_select') {
      const options = [...new Set([...(hint.options ?? []), ...values.flatMap(s => kind === 'select' ? [s] : s.split(/,\s*/))])]
      return { ...field, kind, options }
    }
    return { ...field, kind }
  })
  const group = fields.find(field => field.kind === 'select')
  return { ...db, rows, fields, ...(hints?.board && group && { view: 'board', groupField: group.id }) }
}

function matchDetail(row: Database['rows'][number], title: string, child: Page) {
  if (title && normalize(title) !== normalize(child.title + '\n' + child.blocks[0]?.text)) return false
  if (!title && child.title !== 'Untitled' && child.title) return false
  const lines = child.blocks.flatMap(b => b.text.split('\n')).map(normalize)
  const values = Object.values(row.values).map(String).filter(Boolean)
  return values.length > 0 && values.every(value => lines.some(line => line.endsWith(': ' + normalize(value))))
}

// Never regenerate an existing document. Operate only on runs of unchanged
// original blocks and keep their live IDs. Insertions and edits form boundaries.
function repairBlocks(page: Page, base: Page, assets: Workspace['assets'], databases: Map<string, Page>, layout?: Layout) {
  const originals = new Map<string, number>()
  for (const item of base.blocks) originals.set(blockKey(item), (originals.get(blockKey(item)) ?? 0) + 1)
  const blocks: Block[] = []
  let run: Block[] = []
  const flush = () => {
    if (run.length) blocks.push(...upgradeBlocks({ ...page, blocks: run }, assets, databases, layout))
    run = []
  }
  const baseline = base.blocks.map(blockKey)
  const recorded = same(page.blocks.map(blockKey), baseline) ? page : page.versions?.find(v => same(v.blocks.map(blockKey), baseline))
  const byId = recorded && new Map(recorded.blocks.map(item => [item.id, blockKey(item)]))
  if (!byId) return page.blocks
  for (const item of page.blocks) {
    const signature = blockKey(item)
    const count = originals.get(signature) ?? 0
    if (count && byId.get(item.id) === signature) {
      run.push(item)
      originals.set(signature, count - 1)
    } else {
      flush()
      blocks.push(item)
    }
  }
  flush()
  if (layout) restoreStyles(blocks, layout, new Set(page.blocks))
  return blocks
}

export function repairNotion(current: Workspace, source: NotionSource, fresh = false) {
  const assets = { ...current.assets }
  for (const [id, asset] of Object.entries(source.assets)) {
    if (assets[id]?.type === 'application/octet-stream' && asset.type.startsWith('image/')) assets[id] = { ...assets[id], type: asset.type }
  }
  const original = new Map(source.pages.filter(p => /^notion-[a-f\d]{32}(-row-\d+)?$/.test(p.id)).map(p => [p.id, p]))
  const live = new Map(current.pages.map(p => [p.id, p]))
  const eligible = (page: Page) => original.has(page.id) && !page.deleted && !page.syncConflict
  const databases = new Map<string, Page>()
  const details = new Map<string, string>()
  const redirects = new Map<string, string>()
  let linkedRows = 0
  for (const page of current.pages) {
    if (!page.database || !eligible(page) || !same(page.database, original.get(page.id)?.database)) continue
    const hints = source.hints?.get(page.id)
    const properties = new Map<string, Set<FieldKind>>()
    for (const child of source.pages) {
      if (child.parentId !== page.id) continue
      for (const [name, kind] of source.layouts?.get(child.id)?.properties ?? []) {
        const kinds = properties.get(name) ?? new Set<FieldKind>()
        kinds.add(kind)
        properties.set(name, kinds)
      }
    }
    const fields = Object.fromEntries([...properties].filter(([, kinds]) => kinds.size === 1)
      .map(([name, kinds]) => [name, { kind: [...kinds][0] }]))
    const database = upgradeDatabase(page.database, { ...hints, fields: { ...fields, ...hints?.fields } })
    const children = current.pages.filter(child => child.parentId === page.id && !child.row && eligible(child) &&
      child.title === original.get(child.id)?.title && same(child.blocks.map(blockKey), original.get(child.id)?.blocks.map(blockKey)))
    for (const row of database.rows) {
      const generated = live.get(row.pageId)
      if (!generated || !eligible(generated) || !row.pageId.startsWith(page.id + '-row-') ||
          generated.parentId !== page.id || generated.blocks.length !== 1 ||
          generated.title !== original.get(row.pageId)?.title || generated.blocks.some(b => b.text || b.kind !== 'text') ||
          generated.versions?.length || generated.revision || generated.favorite) continue
      const matches = children.filter(child => matchDetail(row, generated.title, child))
      if (matches.length !== 1 || details.has(matches[0].id)) continue
      details.set(matches[0].id, generated.title)
      redirects.set(generated.id, matches[0].id)
      row.pageId = matches[0].id
      linkedRows++
    }
    // Some exports contain CSV records with no title or properties. Only link
    // existing empty children when their count agrees with the original CSV.
    const blanks = source.blankRows?.get(page.id)
    const empty = children.filter(child => !details.has(child.id) && child.title === 'Untitled' &&
      !child.revision && !child.versions?.length && child.blocks.length === 1 && !child.blocks[0].text && child.blocks[0].kind === 'text')
    if (blanks?.length && blanks.length === empty.length) {
      blanks.forEach((index, n) => {
        const child = empty[n]
        details.set(child.id, '')
        database.rows.splice(index, 0, { pageId: child.id, values: Object.fromEntries(database.fields.map(field => [field.id, ''])) })
        linkedRows++
      })
    }
    databases.set(page.id, { ...page, database })
  }
  const changed: string[] = []
  const pages = current.pages.map(page => {
    if (!eligible(page)) return page
    const base = original.get(page.id)!
    const layout = source.layouts?.get(page.id)
    const hints = source.hints?.get(page.id)
    const next = { ...(databases.get(page.id) ?? page) }
    if (details.has(page.id)) {
      next.row = true
      next.title = details.get(page.id)!
    }
    if (page.icon === 'file' && layout?.icon) {
      const id = layout.icon.slice(-64)
      if (layout.icon.startsWith('image:') && source.assets[id]) assets[id] ??= source.assets[id]
      if (!layout.icon.startsWith('image:') || assets[id]) next.icon = layout.icon
    }
    if (page.cover === undefined && layout?.coverUrl && !page.coverAsset && !page.coverUrl) {
      next.cover = true
      next.coverUrl = layout.coverUrl
    }
    if (page.font === undefined && (hints?.mono ?? layout?.mono)) next.font = 'mono'
    if (page.textSize === undefined && hints?.smallText) next.textSize = 'small'
    if (page.fullWidth === undefined && hints?.fullWidth) next.fullWidth = true
    const target = redirects.get(page.id)
    next.blocks = target ? [{ ...page.blocks[0], kind: 'page', target }] : repairBlocks(page, base, assets, databases, layout)
    if (same(next, page)) return page
    changed.push(page.id)
    if (fresh) return next
    if (!same(next.blocks, page.blocks) || next.title !== page.title) {
      next.versions = [{ id: key(), capturedAt: now(), title: page.title, blocks: page.blocks }, ...(page.versions ?? [])]
    }
    return revisePage(page, next)
  })
  return { workspace: { ...current, pages, assets }, changed, linkedRows }
}
