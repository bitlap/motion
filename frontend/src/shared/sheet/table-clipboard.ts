import { parseDelimited } from '../data/archive/delimited'
import { cellFormatCss, displayCellValue, isCellFormat, type CellFormat } from '../data/cell-format'

function cellText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (!(node instanceof Element)) return ''
  if (node.localName === 'br') return '\n'
  if (['script', 'style', 'template'].includes(node.localName)) return ''
  let text = ''
  for (const child of node.childNodes) {
    if (child instanceof Element && ['div', 'p'].includes(child.localName) && child.previousSibling && !text.endsWith('\n')) text += '\n'
    text += cellText(child)
  }
  return text
}

export function readTableClipboard(data: DataTransfer): string[][] | undefined {
  const html = data.getData('text/html')
  const plain = data.types.includes('text/plain')
  if (plain && /<table\s+data-motion-grid[\s=>]/i.test(html)) {
    // HTML normalizes line endings. Our quoted TSV preserves the original cell value.
    try { return parseDelimited(data.getData('text/plain'), '\t') } catch { /* Try the HTML representation. */ }
  }
  if (/<table[\s>]/i.test(html)) {
    // The template stays detached and inert. Only cell text crosses into the editor.
    const template = document.createElement('template')
    template.innerHTML = html
    const table = template.content.querySelector('table')
    if (table) {
      const motion = table.hasAttribute('data-motion-grid')
      const rows = Array.from(table.rows, row => Array.from(row.cells, cell =>
        motion && cell.hasAttribute('data-motion-value') ? cell.dataset.motionValue! : cellText(cell)))
      if (rows.some(row => row.length)) return rows
    }
  }
  if (!plain) return
  const text = data.getData('text/plain')
  if (!/[\r\n\t]/.test(text)) return [[text]]
  try {
    return parseDelimited(text, '\t')
  } catch {
    return [[text]]
  }
}

export function clipboardFormats(data: DataTransfer, values: string[][]): (CellFormat | null)[][] | undefined {
  const html = data.getData('text/html')
  if (!html.includes('data-motion-formats')) return
  const template = document.createElement('template')
  template.innerHTML = html
  const table = template.content.querySelector<HTMLTableElement>('table[data-motion-grid][data-motion-formats]')
  if (!table || table.rows.length !== values.length) return
  const formats: (CellFormat | null)[][] = []
  for (const row of table.rows) {
    if (row.cells.length !== values[formats.length].length) return
    const cells: (CellFormat | null)[] = []
    for (const cell of row.cells) {
      const raw = cell.dataset.motionFormat
      if (!raw) { cells.push(null); continue }
      try {
        const format: unknown = JSON.parse(raw)
        if (!isCellFormat(format)) return
        cells.push(format)
      } catch { return }
    }
    formats.push(cells)
  }
  return formats
}

function formatAttributes(format?: CellFormat | null) {
  if (!format || !isCellFormat(format)) return ''
  return ' data-motion-format="' + JSON.stringify(format).replace(/"/g, '&quot;') + '" style="' + cellFormatCss(format).replace(/"/g, '&quot;') + '"'
}

export function gridHtml(cells: string[][], formats?: (CellFormat | null)[][], merges?: import('./sheet-structure').SheetRect[]) {
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r\n?|\n/g, '<br>')
  const marker = (formats ? ' data-motion-formats' : '') +
    (merges?.length ? ' data-motion-merges="' + JSON.stringify(merges).replaceAll('"', '&quot;') + '"' : '')
  return '<table data-motion-grid' + marker + '><tbody>' + cells.map((row, r) =>
    '<tr>' + row.map((value, c) => {
      const format = formats?.[r]?.[c]
      const shown = displayCellValue(value, format ?? undefined)
      const raw = shown === value ? '' : ' data-motion-value="' + value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
        .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;').replaceAll('\n', '&#10;') + '"'
      return '<td' + formatAttributes(format) + raw + '>' + escape(shown) + '</td>'
    }).join('') + '</tr>').join('') + '</tbody></table>'
}
