import { unzipSync, type Unzipped } from 'fflate'
import { maxImportedSheetCells } from '../../sheet/sheet'

type Sheet = { name: string; rows: string[][] }
type Relationship = { type: string; path: string }
const invalid = '无法读取此 Excel 工作簿'
const tooLarge = '工作簿太大，请拆分后导入'
const maxXmlBytes = 32 * 1024 * 1024
type Budget = { cells: number; text: number }

function xmlPart(files: Unzipped, path: string, root: string): Element {
  const bytes = files[path]
  if (!bytes) throw new Error(invalid)
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' :
    bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  const xml = new TextDecoder(encoding).decode(bytes)
  if (/<!DOCTYPE/i.test(xml)) throw new Error(invalid)
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.documentElement.localName !== root || doc.getElementsByTagNameNS('*', 'parsererror').length) {
    throw new Error(invalid)
  }
  return doc.documentElement
}

function children(node: Element | undefined, tag: string): Element[] {
  return node ? Array.from(node.children).filter(element => element.localName === tag) : []
}

function child(node: Element | undefined, tag: string): Element | undefined {
  if (!node) return
  for (const element of node.children) {
    if (element.localName === tag) return element
  }
}

function relations(files: Unzipped, source: string): Map<string, Relationship> {
  const folder = source.slice(0, source.lastIndexOf('/') + 1)
  const file = source.slice(folder.length)
  const path = folder + '_rels/' + file + '.rels'
  const result = new Map<string, Relationship>()
  if (!files[path]) return result
  for (const rel of children(xmlPart(files, path, 'Relationships'), 'Relationship')) {
    const target = rel.getAttribute('Target')
    if (!target || rel.getAttribute('TargetMode') === 'External') continue
    // Resolve package-relative URIs without ever requesting an external resource.
    try {
      const relative = new URL(target, 'https://xlsx.invalid/' + folder)
      if (relative.origin !== 'https://xlsx.invalid') continue
      const rawPath = relative.pathname.slice(1)
      const part = files[rawPath] ? rawPath : decodeURIComponent(rawPath)
      result.set(rel.getAttribute('Id') ?? '', { type: rel.getAttribute('Type')?.split('/').pop() ?? '', path: part })
    } catch {
      throw new Error(invalid)
    }
  }
  return result
}

function richText(node?: Element): string {
  if (!node) return ''
  // A rich string may also contain rPh (phonetic guides), which duplicate its text.
  return Array.from(node.children, el => el.localName === 't' ? el.textContent :
    el.localName === 'r' ? child(el, 't')?.textContent : '').join('')
    .replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
}

type Style = { date: boolean; time: boolean; elapsed: boolean; zeros: number }
function cellStyles(root: Element | undefined): Style[] {
  const formats = new Map(children(child(root, 'numFmts'), 'numFmt').map(el =>
    [Number(el.getAttribute('numFmtId')), el.getAttribute('formatCode') ?? '']))
  return children(child(root, 'cellXfs'), 'xf').map(xf => {
    const id = Number(xf.getAttribute('numFmtId'))
    const code = (formats.get(id) ?? '').split(';')[0].toLowerCase()
      .replace(/"[^"]*"|\\.|_.|\*./g, '').replace(/\[(?![hms]+\])[^\]]*\]/g, '')
    const time = [18, 19, 20, 21, 22, 32, 33, 45, 46, 47, 55, 56].includes(id) || /[hs]/.test(code)
    const date = [14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 57, 58].includes(id) ||
      /[yd]/.test(code) || (!time && /m/.test(code))
    return { date, time, elapsed: id === 46 || /\[[hms]+\]/.test(code), zeros: /^0{2,255}$/.test(code) ? code.length : 0 }
  })
}

function formattedNumber(raw: string, style: Style | undefined, date1904: boolean): string {
  if (!style) return raw
  if (style.zeros && /^-?\d+$/.test(raw)) return (raw.startsWith('-') ? '-' : '') + raw.replace(/^-/, '').padStart(style.zeros, '0')
  if (!style.date && !style.time) return raw
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0 || value >= 2_958_466) return raw
  const totalMs = Math.round(value * 86_400_000)
  const days = Math.floor(totalMs / 86_400_000)
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30)
  const iso = new Date(epoch + totalMs).toISOString()
  const day = !date1904 && days === 60 ? '1900-02-29' : iso.slice(0, iso.indexOf('T'))
  let clock = iso.split('T')[1].replace(/(?:\.000)?Z$/, '')
  if (style.elapsed) clock = Math.floor(totalMs / 3_600_000) + clock.slice(2)
  return style.date ? day + (style.time ? ' ' + clock : '') : clock
}

function readCell(cell: Element, strings: string[], styles: Style[], date1904: boolean, warnings: Set<string>): string {
  const type = cell.getAttribute('t')
  const value = child(cell, 'v')?.textContent ?? ''
  const formula = child(cell, 'f')
  if (formula) {
    warnings.add('公式已导入为保存的结果，缺少结果时保留公式文本')
    if (!value && !(type === 'str' && child(cell, 'v'))) {
      if (formula.textContent) return '=' + formula.textContent
      warnings.add('部分共享公式没有保存的结果，相关单元格已留空')
      return ''
    }
  }
  if (type === 'inlineStr') return richText(child(cell, 'is'))
  if (!value) return ''
  if (type === 's') {
    if (!/^\d+$/.test(value) || strings[Number(value)] === undefined) throw new Error(invalid)
    return strings[Number(value)]
  }
  if (type === 'b') return value === '1' || value === 'true' ? 'TRUE' : 'FALSE'
  if (type && type !== 'n') return value
  return formattedNumber(value, styles[Number(cell.getAttribute('s'))], date1904)
}

function readRows(sheet: Element, strings: string[], styles: Style[], date1904: boolean, warnings: Set<string>, budget: Budget): string[][] {
  if (child(sheet, 'mergeCells') || child(sheet, 'drawing')) warnings.add('已导入单元格内容，图片、图表和合并样式未保留')
  const rows: string[][] = []
  let width = 1
  let r = 0
  for (const row of children(child(sheet, 'sheetData'), 'row')) {
    r = row.hasAttribute('r') ? Number(row.getAttribute('r')) : r + 1
    if (!Number.isInteger(r) || r < 1 || r > 1048576) throw new Error(invalid)
    let col = 0
    for (const cell of children(row, 'c')) {
      const ref = cell.getAttribute('r')
      if (ref) {
        const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/i.exec(ref)
        if (!match || Number(match[2]) !== r) throw new Error(invalid)
        col = 0
        for (const letter of match[1].toUpperCase()) col = col * 26 + letter.charCodeAt(0) - 64
      } else col++
      if (col > 16384) throw new Error(invalid)
      const value = readCell(cell, strings, styles, date1904, warnings)
      if (!value) continue
      width = Math.max(width, col)
      // Repeated shared strings can expand far beyond the original XML when persisted.
      budget.text -= value.length
      if (budget.text < 0 || width * Math.max(rows.length, r) > budget.cells) throw new Error(tooLarge)
      const values = rows[r - 1] ??= []
      values[col - 1] = value
    }
  }
  return Array.from({ length: Math.max(1, rows.length) }, (_, row) =>
    Array.from({ length: width }, (_, column) => rows[row]?.[column] ?? ''))
}

export async function readXlsx(bytes: Uint8Array): Promise<{ sheets: Sheet[]; warnings: string[] }> {
  let xmlBytes = 0
  let files: Unzipped
  try {
    files = unzipSync(bytes, { filter(entry) {
      if (!/\.(xml|rels)$/i.test(entry.name)) return false
      xmlBytes += entry.originalSize
      if (xmlBytes > maxXmlBytes) throw new Error(tooLarge)
      return true
    } })
  } catch (error) {
    if (error instanceof Error && error.message === tooLarge) throw error
    throw new Error(invalid)
  }
  const workbookPath = [...relations(files, '').values()].find(rel => rel.type === 'officeDocument')?.path ?? 'xl/workbook.xml'
  const workbook = xmlPart(files, workbookPath, 'workbook')
  const rels = relations(files, workbookPath)
  const part = (type: string) => [...rels.values()].find(rel => rel.type === type)?.path
  const stringsPath = part('sharedStrings')
  const strings = stringsPath ? children(xmlPart(files, stringsPath, 'sst'), 'si').map(richText) : []
  const stylesPath = part('styles')
  const styles = cellStyles(stylesPath ? xmlPart(files, stylesPath, 'styleSheet') : undefined)
  const date1904 = ['1', 'true'].includes(child(workbook, 'workbookPr')?.getAttribute('date1904') ?? '')
  const sheets: Sheet[] = []
  const warnings = new Set<string>()
  const budget = { cells: maxImportedSheetCells, text: maxXmlBytes }
  for (const sheet of children(child(workbook, 'sheets'), 'sheet')) {
    const id = Array.from(sheet.attributes).find(attr => attr.localName === 'id')?.value
    const rel = id && rels.get(id)
    if (!rel) throw new Error(invalid)
    if (rel.type !== 'worksheet') {
      warnings.add('图表工作表已跳过')
      continue
    }
    if (budget.cells < 1) throw new Error(tooLarge)
    const rows = readRows(xmlPart(files, rel.path, 'worksheet'), strings, styles, date1904, warnings, budget)
    sheets.push({ name: sheet.getAttribute('name') ?? '', rows })
    budget.cells -= rows.length * rows[0].length
  }
  if (!sheets.length) throw new Error('工作簿中没有可导入的工作表')
  return { sheets, warnings: [...warnings] }
}
