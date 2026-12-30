import type { Workspace } from '../../shared/data/model'
import { mergeDocuments } from '../../shared/sync/merge-documents'
import { changes, patch } from './delta'

// 仅在本标签页保留未确认内容，退出连接时连同文件草稿一起清除。
const prefix = 'motion-web-draft:'
export function hasDrafts() {
  for (let i = 0; i < sessionStorage.length; i++)
    if (sessionStorage.key(i)?.startsWith(prefix)) return true
  return false
}

export function clearDrafts() {
  for (let i = sessionStorage.length - 1; i >= 0; i--) {
    const key = sessionStorage.key(i)
    if (key?.startsWith(prefix)) sessionStorage.removeItem(key)
  }
}

export function storeDraft(key: string, value: unknown) {
  try {
    if (value == null) sessionStorage.removeItem(prefix + key)
    else sessionStorage.setItem(prefix + key, JSON.stringify(value))
  } catch {
    sessionStorage.removeItem(prefix + key)
    window.dispatchEvent(new Event('motion-draft-full'))
  }
}

export function readDraft<T>(key: string): T | undefined {
  const data = sessionStorage.getItem(prefix + key)
  return data ? JSON.parse(data) : undefined
}

export function pendingEdit(version: string, base: Workspace, delta: ReturnType<typeof changes>) {
  const touched = new Set(delta.pages.map(page => page.id))
  const remaining = delta.ids && new Set(delta.ids)
  const before = base.pages.filter(page => touched.has(page.id) || (remaining && !remaining.has(page.id)))
  return { version, before, delta }
}

export function recoverEdit(current: Workspace, version: string, edit: ReturnType<typeof pendingEdit>) {
  if (edit.version === version) return { workspace: patch(current, edit.delta), conflicts: 0 }
  // 只复原当时改过的页作为共同基线。其他页沿用主机现状，不能撤销断线期间的新增和删除。
  const { delta, before } = edit
  const touched = new Set([...before, ...delta.pages].map(p => p.id))
  const untouched = current.pages.filter(p => !touched.has(p.id))
  const base = { ...current, pages: [...untouched, ...before] }
  const local = { ...current, pages: [...untouched, ...delta.pages], assets: delta.assets ?? current.assets,
    purgedPages: delta.purgedPages, homeId: delta.homeId }
  return mergeDocuments([current, local], base)
}
