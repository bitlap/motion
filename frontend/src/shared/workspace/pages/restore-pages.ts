import { accessiblePages, ancestry, revisePage, titleOf, type Page, type Workspace } from '../../data/model'
import { translate } from '../../i18n/locale'

export type RestoreDecision = { mode: 'overwrite' | 'copy'; expected: Workspace }
export type RestoreCollision = { page: Page; existing: Page[] }

export class RestoreConflictError extends Error {
  constructor(readonly workspace: Workspace, readonly collisions: RestoreCollision[], readonly changed = false) {
    super('恢复位置已有同名文档')
    this.name = 'RestoreConflictError'
  }
}

const nameOf = (page: Page) => titleOf(page).normalize('NFC').trim()

/** 恢复前检查将重新可见的整条祖先链和子树；确认期间资料变化时必须重新确认。 */
export function restoreTrashedPage(workspace: Workspace, id: string, decision?: RestoreDecision): Workspace {
  const target = workspace.pages.find(page => page.id === id && page.deleted)
  if (!target) throw new Error('回收站页面已变化，请重新打开后重试。')
  const chain = new Set(ancestry(id, workspace.pages).map(page => page.id))
  const pages = workspace.pages.map(page => chain.has(page.id) && page.deleted ? revisePage(page, { ...page, deleted: false }) : page)
  const visible = accessiblePages(workspace.pages)
  const visibleIds = new Set(visible.map(page => page.id))
  const returning = accessiblePages(pages).filter(page => !visibleIds.has(page.id))
  // 页面名称只在同一父级下冲突，不干扰其他目录中合法的同名文档。
  const collisions = returning.flatMap(page => {
    const existing = visible.filter(candidate => !!candidate.fileKind === !!page.fileKind && candidate.parentId === page.parentId && nameOf(candidate) === nameOf(page))
    return existing.length ? [{ page, existing }] : []
  })
  if (decision && decision.expected !== workspace) {
    if (collisions.length) throw new RestoreConflictError(workspace, collisions, true)
    throw new Error('回收站或同名文档已变化，请重新点击恢复。')
  }
  if (collisions.length && !decision) throw new RestoreConflictError(workspace, collisions)
  if (!collisions.length) return { ...workspace, pages }

  if (decision!.mode === 'overwrite') {
    const replaced = new Set(collisions.flatMap(collision => collision.existing.map(page => page.id)))
    // 覆盖以移入回收站实现，保留现有文档、子页面和附件的恢复机会。
    const homeReplacement = collisions.find(collision => collision.existing.some(page => page.id === workspace.homeId))?.page.id
    return { ...workspace, homeId: homeReplacement ?? workspace.homeId,
      pages: pages.map(page => replaced.has(page.id) ? revisePage(page, { ...page, deleted: true }) : page) }
  }

  const renamed = new Map<string, string>()
  const occupied = accessiblePages(pages).map(page => ({ parentId: page.parentId, name: nameOf(page) }))
  for (const { page } of collisions) {
    const base = translate('{0}（恢复冲突）', titleOf(page))
    let name = base
    let number = 2
    while (occupied.some(item => item.parentId === page.parentId && item.name === name.normalize('NFC').trim())) name = `${base} (${number++})`
    occupied.push({ parentId: page.parentId, name: name.normalize('NFC').trim() })
    renamed.set(page.id, name)
  }
  // 恢复原页面标识及子树，仅调整冲突名称，原有链接继续有效。
  return { ...workspace, pages: pages.map(page => renamed.has(page.id)
    ? revisePage(page, { ...page, title: renamed.get(page.id)!, syncConflict: undefined }) : page) }
}
