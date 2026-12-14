import { memo, type ComponentProps } from 'react'
import type { ExtraProps } from 'react-markdown'
import type { Root, RootContent } from 'mdast'
import type { Plugin } from 'unified'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import { translate } from '../../i18n'

// Only math nodes produced by the Markdown parser reach KaTeX. Preserve the
// source span for caret positioning and selection across rendered equations.
export const remarkFormula: Plugin<[], Root> = () => (tree, file) => {
  const source = String(file.value)
  function visit(node: RootContent) {
    if (node.type === 'math' || node.type === 'inlineMath') {
      const from = node.position?.start.offset, to = node.position?.end.offset
      const raw = source.slice(from, to)
      const display = node.type === 'math' || raw.startsWith('$$')
      const currency = !display && (/^\$\s|\s\$$/.test(raw) || /^\$\d/.test(raw) && /\d/.test(source[to ?? source.length] ?? ''))
      node.data = { hName: 'span', hProperties: { 'data-source-from': from, 'data-source-to': to,
        'data-math-source': raw, 'data-tex': currency ? undefined : node.value, 'data-display': display ? 'block' : 'inline' },
        hChildren: [{ type: 'text', value: raw }] }
    } else if ('children' in node) node.children.forEach(visit)
  }
  tree.children.forEach(visit)
}

export const Formula = memo(function Formula({ tex, display = false }: { tex: string; display?: boolean }) {
  if (!tex.trim()) return <span className="block-placeholder">{translate('输入 LaTeX 公式')}</span>
  try {
    const html = katex.renderToString(tex, { displayMode: display, trust: false, throwOnError: true, maxSize: 20, maxExpand: 500 })
    return <span className={display ? 'formula formula-display' : 'formula'} dangerouslySetInnerHTML={{ __html: html }} />
  } catch {
    return <span className="formula-error" title={translate('公式语法有误')}>{tex}</span>
  }
})

export function MathSpan({ node, children, ...props }: ComponentProps<'span'> & ExtraProps) {
  const tex = node?.properties['data-tex']
  return <span {...props}>{typeof tex === 'string'
    ? <Formula tex={tex} display={node?.properties['data-display'] === 'block'} /> : children}</span>
}
