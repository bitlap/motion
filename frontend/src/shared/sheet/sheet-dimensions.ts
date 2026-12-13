export type SheetAxis = 'row' | 'column'

export const sheetSizeLimits = {
  row: { min: 24, max: 1200 },
  column: { min: 48, max: 2000 },
} as const

export function validSheetSizes(sizes: unknown, axis: SheetAxis, axisLength: number) {
  if (sizes === undefined) return true
  const { min, max } = sheetSizeLimits[axis]
  return Array.isArray(sizes) && sizes.length <= axisLength &&
    sizes.every(px => px === null || (Number.isInteger(px) && px >= min && px <= max))
}
