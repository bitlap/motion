import { invoke, isTauri } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { sha256 } from '@noble/hashes/sha2.js'
import { openDB } from 'idb'
import { defaultSpaceId, key, type PageIcon, type ProjectSpace, type SpaceCatalog, type Workspace } from './model'
import type { Theme } from '../ui/preferences'

const desktop = isTauri()
let database: ReturnType<typeof openDB> | undefined

function browserDatabase() {
  database ??= openDB('motion-workspace', 1, {
    upgrade(db) {
      db.createObjectStore('state')
      db.createObjectStore('assets')
    },
  })
  return database
}

export const safeAssetId = (id: string) => /^[\da-f]{64}$/i.test(id)

const workspaceKey = (spaceId: string) => spaceId === defaultSpaceId ? 'workspace' : `workspace:${spaceId}`

export async function loadWorkspace(spaceId: string): Promise<Workspace | undefined> {
  const saved = desktop
    ? await invoke<string | null>('load_workspace', { spaceId })
    : await (await browserDatabase()).get('state', workspaceKey(spaceId))
  if (saved == null) return undefined
  const workspace = typeof saved === 'string' ? JSON.parse(saved) : saved
  if (workspace.version !== 1 || !Array.isArray(workspace.pages) || !workspace.assets) {
    throw new Error('无法打开当前版本的资料库')
  }
  return workspace
}

export async function saveWorkspace(spaceId: string, workspace: Workspace) {
  if (desktop) {
    await invoke('save_workspace', { spaceId, contents: JSON.stringify(workspace, null, 2) })
  } else {
    await (await browserDatabase()).put('state', workspace, workspaceKey(spaceId))
  }
}

type WorkspaceUpdate = { spaceId: string; previous: Workspace; workspace: Workspace }

export async function saveWorkspacePair(updates: [WorkspaceUpdate, WorkspaceUpdate]) {
  if (desktop) {
    await invoke('save_workspace_pair', { updates: updates.map(({ spaceId, previous, workspace }) => ({
      spaceId, previous: JSON.stringify(previous), contents: JSON.stringify(workspace, null, 2),
    })) })
    return
  }
  const transaction = (await browserDatabase()).transaction('state', 'readwrite')
  const current = await Promise.all(updates.map(({ spaceId }) => transaction.store.get(workspaceKey(spaceId))))
  if (updates.some(({ previous }, index) => JSON.stringify(previous) !== JSON.stringify(current[index]))) {
    transaction.abort()
    await transaction.done.catch(() => undefined)
    throw new Error('项目空间已被其他窗口修改，请重新打开后再移动')
  }
  await Promise.all([...updates.map(({ spaceId, workspace }) => transaction.store.put(workspace, workspaceKey(spaceId))), transaction.done])
}

function parseSpaces(saved: unknown): SpaceCatalog {
  if (saved == null) return { activeId: defaultSpaceId, spaces: [{ id: defaultSpaceId, name: '默认空间' }] }
  const catalog = (typeof saved === 'string' ? JSON.parse(saved) : saved) as SpaceCatalog
  if (!catalog || !Array.isArray(catalog.spaces) || catalog.spaces.some(space => !space ||
    typeof space.id !== 'string' || !/^[\w-]{1,64}$/.test(space.id) || typeof space.name !== 'string' || !space.name.trim() ||
    (space.syncId !== undefined && (typeof space.syncId !== 'string' || !/^[\w-]{1,64}$/.test(space.syncId) || space.syncId === defaultSpaceId)))) {
    throw new Error('无法读取项目空间列表')
  }
  const ids = new Set(catalog.spaces.map(space => space.id))
  const syncedIds = new Set(catalog.spaces.map(space => space.syncId ?? space.id))
  if (!ids.has(defaultSpaceId) || !ids.has(catalog.activeId) || ids.size !== catalog.spaces.length || syncedIds.size !== catalog.spaces.length) {
    throw new Error('项目空间列表不完整')
  }
  return catalog
}

export async function loadSpaces(): Promise<SpaceCatalog> {
  const saved = desktop ? await invoke<string | null>('load_spaces') : await (await browserDatabase()).get('state', 'spaces')
  const catalog = parseSpaces(saved)
  if (catalog.spaces.some(space => space.id === defaultSpaceId && !space.syncId)) {
    return updateSpaces(latest => ({
      ...latest,
      spaces: latest.spaces.map(space => space.id === defaultSpaceId && !space.syncId ? { ...space, syncId: key() } : space),
    }))
  }
  return catalog
}

async function updateSpaces(change: (catalog: SpaceCatalog) => SpaceCatalog): Promise<SpaceCatalog> {
  if (desktop) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const previous = await invoke<string | null>('load_spaces')
      const catalog = parseSpaces(change(parseSpaces(previous)))
      const saved = await invoke<boolean>('save_spaces', { previous, contents: JSON.stringify(catalog, null, 2) })
      if (saved) return catalog
    }
    throw new Error('项目空间列表正在更新，请重试')
  }

  const transaction = (await browserDatabase()).transaction('state', 'readwrite')
  const catalog = parseSpaces(change(parseSpaces(await transaction.store.get('spaces'))))
  await Promise.all([transaction.store.put(catalog, 'spaces'), transaction.done])
  return catalog
}

export function selectProjectSpace(activeId: string, newSpace?: ProjectSpace) {
  return updateSpaces(({ spaces }) => ({
    activeId,
    spaces: newSpace && !spaces.some(space => space.id === newSpace.id) ? [...spaces, newSpace] : spaces,
  }))
}

export function saveSpaceIcon(id: string, icon?: PageIcon) {
  return updateSpaces(catalog => {
    if (!catalog.spaces.some(space => space.id === id)) throw new Error('找不到项目空间')
    return { ...catalog, spaces: catalog.spaces.map(space => space.id === id ? { ...space, icon } : space) }
  })
}

export function saveSyncedSpace(space: ProjectSpace, expected?: ProjectSpace) {
  return updateSpaces(catalog => {
    const current = catalog.spaces.find(item => item.id === space.id)
    if (current?.name !== expected?.name || current?.icon !== expected?.icon || current?.syncId !== expected?.syncId) {
      throw new Error('本机空间信息在同步期间发生了变化')
    }
    const spaces = current ? catalog.spaces.map(item => item.id === space.id ? space : item) : [...catalog.spaces, space]
    return { ...catalog, spaces }
  })
}

export async function writeAsset(id: string, bytes: Uint8Array) {
  if (!safeAssetId(id)) throw new Error('附件 ID 无效')
  if (desktop) {
    await invoke('write_asset', blobBuffer(bytes), { headers: { 'x-motion-asset': id } })
  } else {
    await (await browserDatabase()).put('assets', bytes, id)
  }
}

export async function readAsset(id: string): Promise<Uint8Array> {
  if (!safeAssetId(id)) throw new Error('附件 ID 无效')
  if (desktop) {
    const data = await invoke<ArrayBuffer | number[]>('read_asset', { id })
    return data instanceof ArrayBuffer ? new Uint8Array(data) : Uint8Array.from(data)
  }
  const value = await (await browserDatabase()).get('assets', id)
  if (!value) throw new Error('找不到该附件')
  return value
}

export const blobBuffer = (bytes: Uint8Array) => new Uint8Array(bytes).buffer

export async function hashAsset(bytes: Uint8Array) {
  const hash = crypto.subtle ? new Uint8Array(await crypto.subtle.digest('SHA-256', blobBuffer(bytes))) : sha256(bytes)
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
}

export const isDesktop = desktop

export type DesktopStorageSettings = { dataDirectory: string; theme: Theme }
export const loadDesktopStorage = (initialTheme: Theme) =>
  invoke<DesktopStorageSettings>('load_storage_settings', { initialTheme })
export const saveDesktopTheme = (theme: Theme) => invoke<void>('save_theme', { theme })
export const changeDesktopDirectory = (directory: string) =>
  invoke<DesktopStorageSettings>('change_data_directory', { directory })
export const chooseDataDirectory = (current: string) =>
  open({ title: '选择 Motion 数据目录', directory: true, multiple: false, defaultPath: current })

export function chooseExportPath(filename: string) {
  return save({ title: '导出 Motion 资料库', defaultPath: filename, filters: [{ name: 'ZIP', extensions: ['zip'] }] })
}

export async function writeExport(path: string, archive: Blob) {
  await writeFile(path, new Uint8Array(await archive.arrayBuffer()))
}
