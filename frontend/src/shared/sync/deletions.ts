import { sha256 } from '@noble/hashes/sha2.js'
import type { Page, SpaceDeletion, Workspace } from '../data/model'

// 内容指纹忽略保存时间、修订计数及回收站状态，用于识别离线设备带回的未修改副本。
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([name, item]) => `${JSON.stringify(name)}:${canonical(item)}`).join(',')}}`
  return JSON.stringify(value) ?? 'null'
}
export function pageFingerprint(page: Page): string {
  const { updatedAt: _, revision: __, versions: ___, deleted: ____, ...body } = page
  return Array.from(sha256(new TextEncoder().encode(canonical(body))), byte => byte.toString(16).padStart(2, '0')).join('')
}
export function mergeDeletionPages(...records: (Record<string, string[]> | undefined)[]): Record<string, string[]> {
  const result: Record<string, string[]> = Object.create(null)
  for (const record of records) for (const [id, hashes] of Object.entries(record ?? {})) {
    result[id] = [...new Set([...(result[id] ?? []), ...hashes])].sort()
  }
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
}
export function deletedWorkspacePages(workspace: Workspace) {
  return mergeDeletionPages(workspace.purgedPages, Object.fromEntries(workspace.pages.map(page => [page.id, [pageFingerprint(page)]])))
}
export function validDeletionPages(value: unknown): value is SpaceDeletion['pages'] {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.entries(value).every(([id, hashes]) =>
    /^[\w-]+$/.test(id) && Array.isArray(hashes) && hashes.length > 0 && hashes.every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash)))
}
