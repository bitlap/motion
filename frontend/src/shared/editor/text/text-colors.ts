import type { Parent, Root, Text } from 'mdast'
import type { Plugin } from 'unified'
import type { ColorRange, TextColor } from '../../data/model'

export const textColors = [
  ['gray', '灰色'], ['red', '红色'], ['orange', '橙色'], ['green', '绿色'], ['blue', '蓝色'], ['purple', '紫色'],
] as const satisfies ReadonlyArray<readonly [TextColor, string]>

function tidy(ranges: ColorRange[]): ColorRange[] | undefined {
  const merged: ColorRange[] = []
  for (const range of ranges.sort((a, b) => a.from - b.from)) {
    if (range.from >= range.to) continue
    const last = merged.at(-1)
    if (last?.color === range.color && last.background === range.background && last.to === range.from) last.to = range.to
    else merged.push({ ...range })
  }
  return merged.length ? merged : undefined
}

export function paintText(ranges: ColorRange[] = [], from: number, to: number, color?: TextColor, background?: boolean) {
  const remaining = ranges.flatMap(range => range.to <= from || range.from >= to ? [range] : [
    { ...range, to: Math.min(from, range.to) }, { ...range, from: Math.max(range.from, to) },
  ])
  if (color) remaining.push({ from, to, color, ...(background && { background }) })
  return tidy(remaining)
}

export function shiftTextColors(ranges: ColorRange[] | undefined, previous: string, next: string) {
  if (!ranges?.length || previous === next) return ranges
  let start = 0
  while (start < previous.length && start < next.length && previous[start] === next[start]) start++
  let oldEnd = previous.length
  let newEnd = next.length
  while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === next[newEnd - 1]) { oldEnd--; newEnd-- }
  const delta = newEnd - oldEnd
  return tidy(ranges.flatMap(range => {
    if (range.to <= start) return [range]
    if (range.from >= oldEnd) return [{ ...range, from: range.from + delta, to: range.to + delta }]
    if (range.from <= start && range.to >= oldEnd) return [{ ...range, to: range.to + delta }]
    return range.from < start ? [{ ...range, to: start }] : [{ ...range, from: newEnd, to: range.to + delta }]
  }))
}

export const remarkTextColors: Plugin<[ColorRange[]?, boolean?], Root> = (ranges = [], sourcePositions = false) => (tree, file) => {
  if (!ranges.length && !sourcePositions) return
  const source = String(file.value)
  const sourceRange = (from: number, to: number) => ({ 'data-source-from': from, 'data-source-to': to })
  const span = (value: string, from: number, to: number, trackSource: boolean, color?: TextColor, background?: boolean): Parent['children'][number] => ({
    type: 'emphasis', children: [{ type: 'text', value }],
    data: { hName: 'span', hProperties: { ...(trackSource && sourceRange(from, to)), ...(color && { 'data-text-color': color, 'data-text-highlight': background || undefined }) } },
  })
  function colorText(node: Text, trackSource: boolean): Parent['children'] {
    const plain = (from: number, to: number) => trackSource ? span(source.slice(from, to), from, to, true) : { type: 'text' as const, value: source.slice(from, to) }
    const from = node.position?.start.offset
    const to = node.position?.end.offset
    if (from === undefined || to === undefined) return [node]
    const matching = ranges.filter(range => range.from < to && range.to > from)
    if (!matching.length) return [trackSource ? span(node.value, from, to, true) : node]
    if (source.slice(from, to) !== node.value) {
      const whole = matching.find(range => range.from <= from && range.to >= to)
      return whole || trackSource ? [span(node.value, from, to, trackSource, whole?.color, whole?.background)] : [node]
    }
    let cursor = from
    const parts: Parent['children'] = []
    for (const range of matching) {
      const start = Math.max(cursor, range.from)
      const end = Math.min(to, range.to)
      if (end <= start) continue
      if (start > cursor) parts.push(plain(cursor, start))
      parts.push(span(source.slice(start, end), start, end, trackSource, range.color, range.background))
      cursor = end
    }
    if (cursor < to) parts.push(plain(cursor, to))
    return parts
  }
  function visit(parent: Parent, trackSource: boolean) {
    parent.children = parent.children.flatMap(node => {
      if (node.type === 'text') return colorText(node, trackSource)
      if (trackSource && node.type === 'inlineCode' && node.position) {
        const start = node.position.start.offset ?? 0
        const end = node.position.end.offset ?? start
        const raw = source.slice(start, end)
        const marker = raw.match(/^`+/)?.[0].length ?? 0
        const inner = raw.slice(marker, -marker)
        const padding = inner.startsWith(' ') && inner.endsWith(' ') && inner.trim() ? 1 : 0
        node.data = { ...node.data, hProperties: sourceRange(start + marker + padding, end - marker - padding) }
      }
      if ('children' in node) visit(node, trackSource && node.type !== 'link' && node.type !== 'linkReference')
      return [node]
    })
  }
  visit(tree, sourcePositions)
}
