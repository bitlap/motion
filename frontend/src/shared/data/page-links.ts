import type { Block } from './model'

export function remapBlockPageLinks(block: Block, pageIds: ReadonlyMap<string, string>): Block {
  if (!pageIds.size) return block
  const remap = (text: string) => text.replace(/motion-page:([\w-]+)/g, (link, id: string) =>
    pageIds.has(id) ? `motion-page:${pageIds.get(id)}` : link)
  return {
    ...block,
    text: remap(block.text),
    ...(block.extra !== undefined && { extra: remap(block.extra) }),
    ...(block.target !== undefined && { target: pageIds.get(block.target) ?? block.target }),
    ...(block.sheetData && { sheetData: {
      ...block.sheetData,
      rows: block.sheetData.rows.map(row => row.map(cell =>
        typeof cell === 'string' ? remap(cell) : { ...cell, source: remap(cell.source), text: remap(cell.text) })),
    } }),
  }
}
