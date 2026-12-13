import { key, type Page, type PageVersion } from './model'
import type { CellFormat } from './cell-format'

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
  const formatLengths = new WeakMap<CellFormat, number>()
  const firstOverBudget = remaining.findIndex(version => {
    characters += version.title.length
    for (const block of version.blocks) {
      characters += block.text.length + (block.extra?.length ?? 0)
      // A stored axis size needs up to four digits (or null) and a comma in JSON.
      characters += 5 * ((block.sheetData?.columnWidths?.length ?? 0) + (block.sheetData?.rowHeights?.length ?? 0))
      if (block.sheetData) for (const row of block.sheetData.rows) {
        for (const cell of row) {
          characters += 1 + (typeof cell === 'string' ? cell.length : cell.text.length + cell.source.length)
          if (typeof cell !== 'string' && cell.format) {
            let length = formatLengths.get(cell.format)
            if (length === undefined) {
              length = JSON.stringify(cell.format).length
              formatLengths.set(cell.format, length)
            }
            characters += length
          }
        }
        if (characters > characterLimit) return true
      }
    }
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
