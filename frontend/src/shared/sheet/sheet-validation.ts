import type { SheetData } from '../data/model'
import { validSheetFilters, validCellRules } from './sheet-tools'
import { isCellFormat } from '../data/cell-format'
import { validSheetSizes } from './sheet-dimensions'
import { validStructure } from './sheet-structure'

export function isSheetData(value: unknown): value is SheetData {
  if (!value || typeof value !== 'object') return false
  const { version, align, rows, columnWidths, rowHeights } = value as Partial<SheetData>
  return version === 1 && Array.isArray(align) && align.length > 0 &&
    align.every(side => side === null || side === 'left' || side === 'right' || side === 'center') &&
    Array.isArray(rows) && rows.length > 0 && validStructure(value as SheetData, rows.length, align.length) &&
    validSheetFilters((value as SheetData).filters, align.length) &&
    validSheetSizes(columnWidths, 'column', align.length) && validSheetSizes(rowHeights, 'row', rows.length) &&
    rows.every(row => Array.isArray(row) && row.length === align.length &&
      row.every(cell => typeof cell === 'string' || cell !== null && typeof cell === 'object' &&
        validCellRules(cell) && typeof cell.text === 'string' && typeof cell.source === 'string' && (cell.format === undefined || isCellFormat(cell.format))))
}
