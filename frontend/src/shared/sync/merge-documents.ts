import { canonical, mergeDeletionPages, pageFingerprint } from './deletions'
import { sha256 } from '@noble/hashes/sha2.js'
import type { Block, Page, PageVersion, Workspace } from '../data/model'
import { remapBlockPageLinks } from '../data/page-links'

// 对象键顺序、保存时间和修订计数不代表正文冲突；历史版本单独合并。
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

function content(page: Page | undefined) {
  if (!page) return 'missing'
  const { updatedAt: _, revision: __, versions: ___, ...body } = page
  return canonical(body)
}

function digest(value: unknown) {
  return Array.from(sha256(new TextEncoder().encode(canonical(value))), byte => byte.toString(16).padStart(2, '0')).join('')
}

function withHistory(pages: Page[]): Page {
  const chosen = [...pages].sort((a, b) => compare(b.updatedAt, a.updatedAt) || compare(canonical(a), canonical(b)))[0]
  const versions = [...new Map(pages.flatMap(page => page.versions ?? []).map(version => [canonical(version), version])).values()]
    .sort((a, b) => compare(b.capturedAt, a.capturedAt) || compare(canonical(a), canonical(b))).slice(0, 20)
  return { ...chosen, revision: Math.max(...pages.map(page => Number.isSafeInteger(page.revision) && page.revision! > 0 ? page.revision! : 1)), ...(versions.length ? { versions } : {}) }
}

function plain(page: Page | undefined): page is Page {
  return !!page && !page.deleted && !page.database && !page.row && !page.sheet && !page.fileKind && !page.taskRecord
}

function metadata({ blocks, title, updatedAt, revision, versions, ...rest }: Page) {
  return canonical(rest)
}

// 只合并能判定来源的块。两边同时改了顺序、同块修改或删除对编辑均转入人工处理。
function mergeBlocks(base: Page, left: Page, right: Page) {
  if (metadata(base) !== metadata(left)) return
  if (left.title !== right.title && left.title !== base.title && right.title !== base.title) return
  const pages = [base, left, right]
  const maps = pages.map(p => new Map(p.blocks.map(b => [b.id, b])))
  if (maps.some((map, i) => map.size !== pages[i].blocks.length || map.has(''))) return
  const [original, a, b] = maps
  const [initial, one, two] = maps.map(map => canonical([...map.keys()]))
  if (initial !== one && initial !== two && one !== two) return
  const order = initial === one ? b : a
  const merged = new Map<string, Block>()
  for (const id of new Set([...original.keys(), ...order.keys()])) {
    const before = canonical(original.get(id))
    const l = canonical(a.get(id)), r = canonical(b.get(id))
    if (l !== r && l !== before && r !== before) return
    const block = l === before ? b.get(id) : a.get(id)
    if (block) merged.set(id, block)
  }
  const page = withHistory([left, right])
  return { ...page, title: left.title === base.title ? right.title : left.title,
    blocks: [...order.keys()].map(id => merged.get(id)!), revision: (page.revision ?? 1) + 1 }
}

export type Decisions = ReadonlyMap<string, number>
export function decisionKey(identity: string, pages: (Page | undefined)[]) {
  if (pages.length !== 2 || !pages.every(plain) || metadata(pages[0]) !== metadata(pages[1])) return
  return digest([identity, ...pages])
}

type Selection = { page: Page; source: number; copy: boolean }

/** 按共同基线做文档级合并；没有基线时保守保留不同正文，不把缺页当作删除。 */
export function mergeDocuments(branches: Workspace[], baseline?: Workspace, conflict?: (id:string)=>void, resolution?: { identity: string; decisions: Decisions }): { workspace: Workspace; conflicts: number } {
  if (!branches.length) throw new Error('没有可合并的文档版本')
  const indexes = branches.map(workspace => new Map(workspace.pages.map(page => [page.id, page])))
  const base = new Map(baseline?.pages.map(page => [page.id, page]))
  const purgedPages = mergeDeletionPages(...branches.map(workspace => workspace.purgedPages), baseline?.purgedPages)
  const ids = new Set([...indexes.flatMap(index => [...index.keys()]), ...base.keys()])
  const selections = new Map<string, Selection>()
  const mappings = branches.map(() => new Map<string, string>())
  const existingCopies = new Map(indexes.flatMap(index => [...index.values()]).filter(page => page.syncConflict)
    .sort((a, b) => compare(b.id, a.id)).map(page => [`${page.syncConflict!.pageId}:${page.syncConflict!.version}`, page]))
  let conflicts = 0

  function copy(page: Page, source: number, context = '') {
    const version = digest([content(page), context])
    let id = `sync-conflict-${digest([page.id, version]).slice(0, 40)}`
    // 同一远端版本反复同步时复用副本；用户已经编辑过的副本不会被旧快照覆盖。
    const existing = existingCopies.get(`${page.id}:${version}`)
    if (existing) {
      mappings[source].set(page.id, existing.id)
      return
    }
    let collision = 0
    while (ids.has(id) || selections.has(id)) id = `sync-conflict-${digest([page.id, version, ++collision]).slice(0, 40)}`
    selections.set(id, { page: { ...page, id, deleted: false, syncConflict: { pageId: page.id, version } }, source, copy: true })
    mappings[source].set(page.id, id)
  }

  for (const id of [...ids].sort()) {
    const previous = base.get(id)
    // 永久删除优先于旧文档；与删除指纹不同的编辑保留为新标识副本，原标识永不复活。
    if (Object.hasOwn(purgedPages, id)) {
      const changed = indexes.flatMap((index, source) => {
        const page = index.get(id)
        return page && !purgedPages[id].includes(pageFingerprint(page)) && (!previous || pageFingerprint(page) !== pageFingerprint(previous)) ? [{ page, source }] : []
      })
      if (changed.length) { conflicts++; conflict?.(id) }
      const versions = new Map<string, typeof changed>()
      for (const candidate of changed) {
        const signature = content(candidate.page)
        versions.set(signature, [...versions.get(signature) ?? [], candidate])
      }
      for (const version of versions.values()) {
        const representative = withHistory(version.map(candidate => candidate.page))
        copy(representative, version[0].source, 'permanent-deletion')
        const copyId = mappings[version[0].source].get(id)!
        for (const candidate of version) mappings[candidate.source].set(id, copyId)
      }
      if (previous) purgedPages[id] = [...new Set([...purgedPages[id], pageFingerprint(previous)])].sort()
      continue
    }
    const candidates = indexes.map((index, source) => ({ page: index.get(id), source }))
    const changed = previous ? candidates.filter(candidate => content(candidate.page) !== content(previous)) : candidates.filter(candidate => candidate.page)
    const relevant = changed.length ? changed : candidates.filter(candidate => candidate.page)
    const variants = new Map<string, typeof candidates>()
    for (const candidate of relevant) {
      const signature = content(candidate.page)
      variants.set(signature, [...variants.get(signature) ?? [], candidate])
    }
    if (!variants.size) continue
    // 并发删除与编辑时保留删除状态，编辑版本作为可见副本留下；两个编辑版本按内容稳定排序。
    const ordered = [...variants.entries()].sort(([a, av], [b, bv]) =>
      Number(!!bv[0].page?.deleted || !bv[0].page) - Number(!!av[0].page?.deleted || !av[0].page) || compare(a, b))
    if (ordered.length === 2 && candidates.length === 2) {
      const [left, right] = candidates.map(c => c.page)
      if (plain(left) && plain(right) && metadata(left) === metadata(right)) {
        const auto = plain(previous) && mergeBlocks(previous, left, right)
        if (auto) {
          selections.set(id, {page:auto, source:0, copy:false})
          continue
        }
        // 决策绑定两端的实际内容。确认前任一端发生变化，就不能套用旧选择。
        const preferred = resolution?.decisions.get(decisionKey(resolution.identity, [left, right])!)
        if (preferred === 0 || preferred === 1) {
          const [keep, other] = preferred ? [right, left] : [left, right]
          const history = withHistory([keep, other])
          const version = { id: digest(other), capturedAt: other.updatedAt, title: other.title, blocks: other.blocks }
          const versions = [version, ...(history.versions ?? []).filter(v => v.id !== version.id)].slice(0, 20)
          selections.set(id, { page: { ...keep, versions, revision: (history.revision ?? 1) + 1,
            updatedAt: history.updatedAt }, source:preferred, copy:false })
          continue
        }
      }
    }
    if (ordered.length > 1) { conflicts++; conflict?.(id) }
    const first = ordered[0][1]
    const existing = first.flatMap(candidate => candidate.page ? [candidate.page] : [])
    if (existing.length) selections.set(id, { page: withHistory(existing), source: first.find(candidate => candidate.page)!.source, copy: false })
    else if (ordered.length > 1 && previous) selections.set(id, { page: { ...previous, deleted: true }, source: 0, copy: false })
    for (const [, version] of ordered.slice(1)) {
      const pages = version.flatMap(candidate => candidate.page ? [candidate.page] : [])
      if (!pages.length) continue
      const representative = withHistory(pages)
      copy(representative, version[0].source)
      const copyId = mappings[version[0].source].get(id)!
      for (const candidate of version) mappings[candidate.source].set(id, copyId)
    }
  }

  // 祖先被另一端删除时恢复必要容器，尤其不能让记录脱离数据库而丢失字段值。
  for (const { page, source, copy: copied } of selections.values()) {
    if (!copied || !page.parentId || mappings[source].has(page.parentId)) continue
    const parent = selections.get(page.parentId)?.page
    const original = indexes[source].get(page.parentId)
    if ((!parent || parent.deleted) && original && !original.deleted) copy(original, source, 'ancestor-recovery')
  }
  // 仅复制冲突文档下的必要子树，保证副本数据库的记录和子页面仍属于副本文档。
  for (let source = 0; source < branches.length; source++) {
    const visited = new Set<string>()
    function descendants(id: string, visiting: Set<string>) {
      if (visited.has(id) || visiting.has(id)) return
      visiting.add(id)
      const page = indexes[source].get(id)
      if (page?.parentId && indexes[source].has(page.parentId)) {
        descendants(page.parentId, visiting)
        const parentCopy = mappings[source].get(page.parentId)
        if (parentCopy && parentCopy !== page.parentId && !mappings[source].has(id)) copy(page, source, parentCopy)
      }
      visiting.delete(id)
      visited.add(id)
    }
    for (const id of indexes[source].keys()) descendants(id, new Set())
  }

  const remapBlocks = (blocks: Block[], mapping: Map<string, string>) => blocks.map(block => remapBlockPageLinks(block, mapping))
  const pages = [...selections.values()].map(({ page, source, copy }) => {
    const mapping = mappings[source]
    const parentId = copy && page.parentId ? mapping.get(page.parentId) ?? page.parentId : page.parentId
    return { ...page, parentId,
      blocks: remapBlocks(page.blocks, mapping),
      ...(page.versions ? { versions: page.versions.map((version: PageVersion) => ({ ...version, blocks: remapBlocks(version.blocks, mapping) })) } : {}),
      ...(page.database ? { database: { ...page.database, rows: page.database.rows.map(row => ({ ...row, pageId: mapping.get(row.pageId) ?? row.pageId })) } } : {}),
    }
  })
  const byId = new Map(pages.map(page => [page.id, page]))
  // 删除了祖先但同时编辑了后代时，保留下来的文档必须仍可访问。
  for (const page of pages) if (!page.deleted && page.parentId && (!byId.has(page.parentId) || byId.get(page.parentId)?.deleted)) page.parentId = null
  // 两台离线设备可能分别把 A 移进 B、B 移进 A。按 ID 确定地断开一条边。
  const checked = new Set<string>()
  for (const page of pages) {
    if (!page.fileKind || checked.has(page.id)) continue
    let current: Page | undefined = page
    const path = new Set<string>()
    while (current?.parentId && !checked.has(current.id)) {
      if (path.has(current.id)) {
        const ids = [...path]
        byId.get(ids.slice(ids.indexOf(current.id)).sort()[0])!.parentId = null
        break
      }
      path.add(current.id)
      const parent: Page | undefined = byId.get(current.parentId)
      if (parent?.fileKind !== 'folder') { current.parentId = null; break }
      current = parent
    }
    for (const id of path) checked.add(id)
  }
  const homeId = branches.map(workspace => workspace.homeId).find(id => byId.has(id) && !byId.get(id)?.deleted)
    ?? pages.find(page => !page.deleted)?.id ?? pages[0]?.id ?? branches[0].homeId
  const assets = Object.fromEntries(branches.flatMap(workspace => Object.entries(workspace.assets))
    .sort(([a, av], [b, bv]) => compare(a, b) || Number(!!bv.parts) - Number(!!av.parts) || compare(canonical(av), canonical(bv))))
  return { workspace: { version: 1, pages, assets, homeId, ...(Object.keys(purgedPages).length ? { purgedPages } : {}) }, conflicts }
}
