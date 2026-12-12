import { useLayoutEffect, type RefObject } from 'react'
import { ChevronDown, PanelTop, TableCellsMerge, TableCellsSplit } from 'lucide-react'
import { containsFreezeBoundary, mergeRange, type SheetRect } from './sheet-structure'
import { useTranslation } from '../i18n'
import type { MarkdownTable } from '../editor/text/markdown-input'
import './sheet-structure.css'

export function SheetStructureTools({ table, bounds, hasSelection, change }: {
  table: MarkdownTable; bounds: SheetRect; hasSelection: boolean; change: (next: MarkdownTable) => void
}) {
  const t = useTranslation()
  const exact = table.merges?.some(rect => rect.top === bounds.top && rect.bottom === bounds.bottom && rect.left === bounds.left && rect.right === bounds.right)
  const single = bounds.top === bounds.bottom && bounds.left === bounds.right
  const filtered = !!table.filters?.length && bounds.top !== bounds.bottom
  const canMerge = hasSelection && !single && !containsFreezeBoundary(bounds, table) && !filtered
  const action = exact ? t('拆分单元格') : t('合并单元格')
  const MergeIcon = exact ? TableCellsSplit : TableCellsMerge
  const frozen = !!(table.frozenRows || table.frozenColumns)

  function freeze(option: string) {
    if (option === 'none') {
      change({ ...table, frozenRows: undefined, frozenColumns: undefined })
      return
    }
    const row = option === 'first-row' || option === 'rows'
    const count = option === 'first-row' || option === 'first-column' ? 1 : (row ? bounds.bottom : bounds.right) + 1
    change({ ...table, [row ? 'frozenRows' : 'frozenColumns']: count })
  }

  const crosses = (axis: 'row' | 'column', count: number) =>
    table.merges?.some(rect => axis === 'row' ? rect.top < count && rect.bottom >= count : rect.left < count && rect.right >= count) ?? false
  return <div className="sheet-structure-tools">
    <button type="button" disabled={!hasSelection || (!exact && !canMerge)} aria-label={action}
      title={!exact && filtered ? t('清除筛选后即可跨行合并') : !exact && containsFreezeBoundary(bounds, table) ? t('合并区域不能跨越冻结边界') : action}
      onMouseDown={event => event.preventDefault()} onClick={() => change(mergeRange(table, bounds, !!exact))}>
      <MergeIcon size={16} aria-hidden="true" /><span>{action}</span>
    </button>
    <label className="sheet-freeze-select" data-active={frozen || undefined} title={t('冻结')}>
      <PanelTop size={15} aria-hidden="true" /><span>{t('冻结')}</span><ChevronDown size={10} aria-hidden="true" />
      <select aria-label={t('冻结')} value="" onChange={event => freeze(event.target.value)}>
        <option hidden value="">{t('冻结')}</option>
        <option value="first-row" disabled={crosses('row', 1) || table.rows.length <= 1}>{t('冻结首行')}</option>
        <option value="first-column" disabled={crosses('column', 1) || table.align.length <= 1}>{t('冻结首列')}</option>
        <option value="rows" disabled={!hasSelection || bounds.bottom === 0 || bounds.bottom + 1 >= table.rows.length || crosses('row', bounds.bottom + 1)}>{t('冻结至第 {0} 行', bounds.bottom + 1)}</option>
        <option value="columns" disabled={!hasSelection || bounds.right === 0 || bounds.right + 1 >= table.align.length || crosses('column', bounds.right + 1)}>{t('冻结前 {0} 列', bounds.right + 1)}</option>
        <option value="none" disabled={!frozen}>{t('取消冻结')}</option>
      </select>
    </label>
  </div>
}

export function useFrozenOffsets(gridRef: RefObject<HTMLTableElement | null>, rows: number, columns: number, height: number, width: number) {
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid || (!rows && !columns) || !grid.tHead) return
    const head = grid.tHead.rows[0]
    const topRows = Array.from({ length: rows }, (_, r) => grid.tBodies[0].rows[r])
    const leftCells = Array.from({ length: columns + 1 }, (_, c) => head.cells[c])
    function update() {
      if (!grid) return
      let top = head.getBoundingClientRect().height
      for (const [r, tr] of topRows.entries()) {
        grid.style.setProperty(`--sheet-top-${r}`, `${top}px`)
        top += tr.getBoundingClientRect().height
      }
      let left = leftCells[0].getBoundingClientRect().width
      for (let c = 0; c < columns; c++) {
        grid.style.setProperty(`--sheet-left-${c}`, `${left}px`)
        left += leftCells[c + 1].getBoundingClientRect().width
      }
      grid.parentElement!.style.scrollPadding = `${top}px 0 0 ${left}px`
    }
    update()
    const observer = new ResizeObserver(update)
    for (const element of [head, ...topRows, ...leftCells]) observer.observe(element)
    const scroller = grid.parentElement!
    return () => {
      observer.disconnect()
      scroller.style.removeProperty('scroll-padding')
      for (let r = 0; r < rows; r++) grid.style.removeProperty(`--sheet-top-${r}`)
      for (let c = 0; c < columns; c++) grid.style.removeProperty(`--sheet-left-${c}`)
    }
  }, [gridRef, rows, columns, height, width])
}
