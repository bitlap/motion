import { headingLevel, listStart, type Block } from '../../data/model'
import { blockRows } from '../blocks/block-layout'

type Heading = { id: string; level: number }

export function documentLayout(blocks: Block[]) {
  const rows = blockRows(blocks)
  const owners = new Map<string, string[]>()
  const foldable = new Set<string>()
  const numbers = new Map<string, number>()
  const main: Heading[] = []
  let mainNumber: number | undefined

  function visit(item: Block, headings: Heading[], outer: Heading[] = []) {
    const level = headingLevel(item.kind)
    if (level) while (headings.length && headings.at(-1)!.level >= level) headings.pop()
    const parents = [...outer, ...headings].map(heading => heading.id)
    if (parents.length) owners.set(item.id, parents)
    for (const id of parents) foldable.add(id)
    if (level) headings.push({ id: item.id, level })
  }

  function number(item: Block, previous: number | undefined) {
    if (item.kind !== 'numbered') return undefined
    const value = previous === undefined ? listStart(item) : previous + 1
    numbers.set(item.id, value)
    return value
  }

  for (const row of rows) {
    if (!row.group) {
      const item = row.columns[0][0]
      visit(item, main)
      mainNumber = number(item, mainNumber)
      continue
    }
    mainNumber = undefined
    for (const column of row.columns) {
      const headings: Heading[] = []
      let columnNumber: number | undefined
      for (const item of column) {
        visit(item, headings, main)
        columnNumber = number(item, columnNumber)
      }
    }
  }

  return { rows, owners, foldable, numbers }
}

export function toggleHeading(folded: ReadonlySet<string>, id: string) {
  const next = new Set(folded)
  if (!next.delete(id)) next.add(id)
  return next
}

export function revealSection(folded: ReadonlySet<string>, parents: string[] | undefined) {
  if (!parents?.some(id => folded.has(id))) return folded
  const next = new Set(folded)
  for (const id of parents) next.delete(id)
  return next
}
