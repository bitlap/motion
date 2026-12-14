import type { Parent, Root } from 'mdast'
import type { Plugin } from 'unified'

// Recognize only the exact paired tags. All other HTML stays inert.
export function joinUnderlines(parent: Parent) {
  const nodes = parent.children
  const openings: number[] = []
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    if ('children' in node) joinUnderlines(node)
    if (node.type !== 'html') continue
    if (node.value === '<u>') openings.push(i)
    if (node.value !== '</u>' || !openings.length) continue
    const start = openings.pop()!
    const children = nodes.slice(start + 1, i) as import('mdast').PhrasingContent[]
    nodes.splice(start, i - start + 1, {
      type: 'emphasis', children, data: { hName: 'u' },
      position: { start: nodes[start].position!.start, end: node.position!.end },
    })
    i = start
  }
}

export const remarkUnderline: Plugin<[], Root> = () => tree => joinUnderlines(tree)
