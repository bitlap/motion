import { key, type Page, type PageVersion } from './model'

const snapshotInterval = 60_000
const versionLimit = 20
const characterLimit = 2_000_000

export function savePageVersion(page: Page, capturedAt = new Date()): Page {
  const versions = page.versions ?? []
  const latest = versions[0]
  if (latest?.title === page.title && JSON.stringify(latest.blocks) === JSON.stringify(page.blocks)) return page
  const snapshot: PageVersion = { id: key(), capturedAt: capturedAt.toISOString(), title: page.title, blocks: page.blocks }
  const remaining = [snapshot, ...versions].slice(0, versionLimit)
  let characters = 0
  const firstOverBudget = remaining.findIndex(version => {
    characters += version.title.length + version.blocks.reduce((sum, block) => sum + block.text.length + (block.extra?.length ?? 0), 0)
    return characters > characterLimit
  })
  return { ...page, versions: firstOverBudget < 0 ? remaining : remaining.slice(0, Math.max(1, firstOverBudget)) }
}

export function keepPreviousPageVersion(previous: Page, next: Page, at = new Date()): Page {
  if (previous.title === next.title && previous.blocks === next.blocks) return next
  const latest = previous.versions?.[0]
  if (latest && at.getTime() - Date.parse(latest.capturedAt) < snapshotInterval) return next
  const saved = savePageVersion(previous, at)
  return saved === previous ? next : { ...next, versions: saved.versions }
}
