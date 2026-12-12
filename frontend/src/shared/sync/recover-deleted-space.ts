import { translate } from '../i18n'
import type { Page, SpaceDeletion, Workspace } from '../data/model'
import { pageFingerprint } from './deletions'
import { mergeDocuments } from './merge-documents'

/** 只保留删除时尚未见过的修改，并携带必要祖先及数据库记录，避免恢复后记录失去字段。 */
export function changedAfterDeletion(workspace: Workspace, deletion: SpaceDeletion): Workspace {
  const byId = new Map(workspace.pages.map(page => [page.id, page]))
  const changed = workspace.pages.filter(page => !Object.hasOwn(deletion.pages, page.id) || !deletion.pages[page.id].includes(pageFingerprint(page)))
  const included = new Set(changed.map(page => page.id))
  for (const id of included) {
    const parent = byId.get(id)?.parentId
    if (parent && byId.has(parent)) included.add(parent)
  }
  // 数据库副本必须保留记录和字段值；普通目录无需复制未修改的兄弟页面。
  const databases = new Set([...included].filter(id => byId.get(id)?.database))
  for (const page of workspace.pages) if (page.parentId && databases.has(page.parentId)) included.add(page.id)
  return { ...workspace, pages: workspace.pages.filter(page => included.has(page.id)) }
}

/** 内容指纹决定恢复标识；失败重试不会重复插入，也不会覆盖用户已经编辑或删除的恢复副本。 */
export function recoverDeletedSpace(destination: Workspace, branches: Workspace[], identity: string): Workspace {
  const recovered = mergeDocuments(branches).workspace
  const mapping = new Map(recovered.pages.map(page => [page.id, `recovered-${pageFingerprint(page)}`]))
  const folderId = `recovered-space-${identity}`
  const folder: Page = { id: folderId, title: translate('恢复的文档'), parentId: null, icon: 'folder',
    blocks: [], favorite: false, updatedAt: '2000-01-01T00:00:00.000Z' }
  const remap = (text: string) => text.replace(/motion-page:([\w-]+)/g, (match, id) => `motion-page:${mapping.get(id) ?? id}`)
  const blocks = (blocks: Page['blocks']) => blocks.map(block => ({ ...block, text: remap(block.text),
    ...(block.extra === undefined ? {} : { extra: remap(block.extra) }),
    ...(block.target ? { target: mapping.get(block.target) ?? block.target } : {}) }))
  const pages = recovered.pages.map(page => ({ ...page, id: mapping.get(page.id)!, deleted: false,
    parentId: page.parentId && mapping.get(page.parentId) || folderId,
    blocks: blocks(page.blocks),
    ...(page.versions ? { versions: page.versions.map(version => ({ ...version, blocks: blocks(version.blocks) })) } : {}),
    ...(page.database ? { database: { ...page.database, rows: page.database.rows.map(row => ({ ...row, pageId: mapping.get(row.pageId) ?? row.pageId })) } } : {}),
  }))
  const existing = new Set([...destination.pages.map(page => page.id), ...Object.keys(destination.purgedPages ?? {})])
  if (Object.hasOwn(destination.purgedPages ?? {}, folderId)) return destination
  const additions = pages.filter(page => !existing.has(page.id))
  if (!additions.length) return destination
  return { ...destination, starter: undefined, assets: { ...destination.assets, ...recovered.assets },
    pages: [...destination.pages, ...(!existing.has(folderId) ? [folder] : []), ...additions] }
}
