import { accessiblePages, createEmptyWorkspace, type Workspace } from '../../data/model'
import { copyPages, referencedIds, subset, usedAssets } from '../../files/references'

export type BackupRow = { id: string; space: string; name: string; created: number; bytes: number; pinned: boolean }

// 显示时间和调度共用同一规则。
export function nextBackup(rows: BackupRow[], sources: string[], hours: number, now: number) {
  if (!hours || !sources.length) return undefined
  const latest = new Map<string, number>()
  for (const row of rows) latest.set(row.space, Math.max(latest.get(row.space) ?? 0, row.created))
  return Math.min(...sources.map(id => latest.has(id) ? latest.get(id)! + hours * 3600000 : now))
}

// 只处理同一资料库同一空间。先保留最近七天的每日版本，再按周、月降采样。
export function expiredBackups(rows: BackupRow[], source: string, now: number, keep: number) {
  const versions = rows.filter((row) => row.space === source && !row.pinned).sort((a, b) => b.created - a.created)
  if (keep) return versions.slice(keep)
  const buckets = new Set<string>()
  return versions.filter((row, i) => {
    const age = (now - row.created) / 86400000
    const stamp = new Date(row.created).toISOString()
    const bucket = age < 7 ? stamp.slice(0, 10) : age < 35 ? 'w' + Math.floor(age / 7) : stamp.slice(0, 7)
    if (i && (age > 365 || buckets.has(bucket))) return true
    buckets.add(bucket)
    return false
  })
}

export function recoveredCopy(snapshot: Workspace, pageId?: string): Workspace {
  const pages = pageId ? subset(snapshot, pageId) : [...snapshot.pages]
  if (pageId) {
    const files = new Set(pages.flatMap((page) => [...referencedIds(page.blocks)]))
    const included = new Set(pages.map((p) => p.id))
    for (const p of accessiblePages(snapshot.pages))
      if (p.fileKind === 'file' && files.has(p.id) && !included.has(p.id)) pages.push(p)
  }
  const copied = copyPages(pages)
  const home = copied[pages.findIndex((p) => p.id === snapshot.homeId)]
  const base = createEmptyWorkspace()
  const ids = usedAssets(copied, true)
  return {
    ...base,
    pages: home ? copied : [...base.pages, ...copied],
    homeId: home?.id ?? base.homeId,
    assets: pageId ? Object.fromEntries(Object.entries(snapshot.assets).filter(([id]) => ids.has(id))) : snapshot.assets,
  }
}
