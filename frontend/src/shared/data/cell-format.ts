/// <reference lib="es2023.intl" />
import type { CSSProperties } from 'react'
import { getLocale } from '../i18n/locale'

export type CellFormat = {
  font?: 'sans' | 'serif' | 'mono'
  size?: number
  color?: string
  fill?: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  align?: 'left' | 'center' | 'right'
  vertical?: 'top' | 'middle' | 'bottom'
  wrap?: 'wrap' | 'clip' | 'overflow'
  borders?: number
  number?: 'number' | 'currency' | 'percent' | 'text'
  decimals?: number
}
export type CellFormatPatch = { [K in keyof CellFormat]?: CellFormat[K] | null }
export const cellFontSizes = [10, 12, 14, 16, 18, 24, 32] as const
const keys = ['font', 'size', 'color', 'fill', 'bold', 'italic', 'underline', 'strike', 'align', 'vertical', 'wrap', 'borders', 'number', 'decimals'] as const
export const borderSides = { top: 1, right: 2, bottom: 4, left: 8 } as const
export const maxDecimalPlaces = 10
const fonts = {
  sans: 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif',
  serif: 'Charter, Georgia, "Songti SC", SimSun, serif',
  mono: 'ui-monospace, "SF Mono", Consolas, monospace',
}
const hex = /^#[\da-f]{6}$/i

function validProperty(key: string, value: unknown) {
  switch (key) {
    case 'font': return typeof value === 'string' && Object.hasOwn(fonts, value)
    case 'size': return cellFontSizes.some(size => size === value)
    case 'color': case 'fill': return typeof value === 'string' && hex.test(value)
    case 'align': return value === 'left' || value === 'center' || value === 'right'
    case 'vertical': return value === 'top' || value === 'middle' || value === 'bottom'
    case 'wrap': return value === 'wrap' || value === 'clip' || value === 'overflow'
    case 'number': return value === 'number' || value === 'currency' || value === 'percent' || value === 'text'
    case 'decimals': return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maxDecimalPlaces
    case 'borders': return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 15
    case 'bold': case 'italic': case 'underline': case 'strike': return typeof value === 'boolean'
    default: return false
  }
}

export function isCellFormat(value: unknown): value is CellFormat {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(value).every(([key, val]) => validProperty(key, val))
}

export function validDatabaseFormats(database: { titleFormat?: unknown; fields: unknown[] }) {
  return (database.titleFormat === undefined || isCellFormat(database.titleFormat)) && database.fields.every(field =>
    !!field && typeof field === 'object' && (!('format' in field) || field.format === undefined || isCellFormat(field.format)))
}

export function patchCellFormat(current: CellFormat | undefined, patch: CellFormatPatch | null): CellFormat | undefined {
  if (patch === null) return undefined
  const next = { ...current }
  for (const key of keys) {
    const value = patch[key]
    if (value === undefined) continue
    if (value === null || value === false) delete next[key]
    else if (validProperty(key, value)) Object.assign(next, { [key]: value })
  }
  if (keys.every(key => current?.[key] === next[key])) return current
  return Object.keys(next).length ? next : undefined
}

export function commonCellFormat(formats: Iterable<CellFormat | undefined>) {
  const mixed = new Set<keyof CellFormat>()
  let first: CellFormat | undefined
  let started = false
  for (const format of formats) {
    if (!started) { first = format; started = true; continue }
    if (first === format) continue
    for (const key of keys) if (first?.[key] !== format?.[key]) mixed.add(key)
    if (mixed.size === keys.length) break
  }
  const format = { ...first }
  for (const key of mixed) delete format[key]
  return { format, mixed }
}

function contrastingInk(fill: string) {
  const [r, g, b] = [1, 3, 5].map(start => {
    const channel = parseInt(fill.slice(start, start + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return r * 0.2126 + g * 0.7152 + b * 0.0722 > 0.18 ? '#101010' : '#ffffff'
}

export function decimalPlaces(text: string, format?: CellFormat): number {
  if (format?.decimals != null) return format.decimals
  if (format?.number === 'percent') return 0
  if (format?.number === 'currency' || format?.number === 'number') return 2
  if (!numericText.test(text.trim())) return 0
  const [mantissa, exponent] = text.trim().toLowerCase().split('e')
  const fraction = mantissa.split('.')[1] ?? ''
  return Math.max(0, Math.min(maxDecimalPlaces, fraction.length - Number(exponent || 0)))
}

const numericText = /^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
const numberFormatters = new Map<string, Intl.NumberFormat>()

/** The string in the model remains the source for editing, CSV, and internal TSV. */
export function displayCellValue(text: string, format?: CellFormat, locale = getLocale()): string {
  if (!format?.number || format.number === 'text' || !numericText.test(text.trim())) return text
  const decimal = text.trim().replaceAll(',', '')
  if (!Number.isFinite(Number(decimal))) return text
  const places = decimalPlaces(text, format)
  const key = `${locale}:${format.number}:${places}`
  let formatter = numberFormatters.get(key)
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: format.number === 'number' ? 'decimal' : format.number,
      currency: 'CNY', minimumFractionDigits: places, maximumFractionDigits: places,
    })
    numberFormatters.set(key, formatter)
  }
  // Passing the decimal string avoids rounding large amounts before display.
  return formatter.format(decimal as `${number}`)
}

const borderShadows = ['0 1px', '-1px 0', '0 -1px', '1px 0']

export function cellFormatStyle(format?: CellFormat): CSSProperties {
  if (!format) return {}
  return {
    fontFamily: format.font && fonts[format.font], fontSize: format.size,
    fontWeight: format.bold ? 700 : undefined, fontStyle: format.italic ? 'italic' : undefined,
    textDecoration: [format.underline && 'underline', format.strike && 'line-through'].filter(Boolean).join(' ') || undefined,
    textAlign: format.align, verticalAlign: format.vertical,
    boxShadow: format.borders ? borderShadows.flatMap((offset, index) =>
      format.borders! & (1 << index) ? [`inset ${offset} var(--muted, #697586)`] : []).join(', ') : undefined,
    backgroundColor: format.fill, color: format.color ?? (format.fill && contrastingInk(format.fill)),
  }
}

// Portable CSS for clipboard HTML and the native print view.
export function cellFormatCss(format: CellFormat) {
  const styles = cellFormatStyle(format)
  delete styles.boxShadow
  if (format.wrap) styles.whiteSpace = format.wrap === 'wrap' ? 'pre-wrap' : 'pre'
  if (format.wrap === 'clip') styles.overflow = 'hidden'
  const css = Object.entries(styles).filter(([, value]) => value !== undefined)
    .map(([key, value]) => key.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) + ':' + (key === 'fontSize' ? value + 'px' : value)).join(';')
  const borders = Object.entries(borderSides).filter(([, bit]) => (format.borders ?? 0) & bit)
    .map(([side]) => `border-${side}:1px solid #697586`)
  return [css, ...borders].filter(Boolean).join(';')
}
