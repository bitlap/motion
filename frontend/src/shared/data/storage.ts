import { validateTasks } from '../tasks/validate'
import { validateFiles } from '../files/parts'
import { deletedWorkspacePages, mergeDeletionPages, validDeletionPages } from '../sync/deletions'
import { translate, type LanguagePreference } from '../i18n'
import { invoke } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { sha256 } from '@noble/hashes/sha2.js'
import { openDB } from 'idb'
import { defaultSpaceId, defaultSpaceName, key, type SpaceDeletion, type SpaceDetails, type ProjectSpace, type SpaceCatalog, type Workspace } from './model'
import { isSheetData } from '../sheet/sheet-validation'
import { validDatabaseFormats } from './cell-format'
import type { Theme } from '../ui/preferences'

import * as web from '../../platform/web/client'
import { isNative } from '../../platform/runtime'
import { invokeBinary } from '../../platform/binary'
export { isDesktop, isNative, isIOS, isMobile } from '../../platform/runtime'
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
  if (web.hosted) return parseWorkspace(await web.load(spaceId))
  const saved = isNative
    ? await invoke<string | null>('load_workspace', { spaceId })
    : await (await browserDatabase()).get('state', workspaceKey(spaceId))
  return parseWorkspace(saved)
}

export function parseWorkspace(saved: unknown): Workspace | undefined {
  if (saved == null) return undefined
  const workspace = (typeof saved === 'string' ? JSON.parse(saved) : saved) as Workspace
  if (workspace?.version !== 1 || !Array.isArray(workspace.pages) || !workspace.assets) {
    throw new Error('无法打开当前版本的资料库')
  }
  const validSheets = (blocks: Workspace['pages'][number]['blocks']) =>
    Array.isArray(blocks) && blocks.every(item => item.sheetData === undefined || (item.kind === 'markdown' && isSheetData(item.sheetData)))
  if (workspace.pages.some(page => !validSheets(page.blocks) || page.versions?.some(version => !validSheets(version.blocks))
    || (page.database && (!Array.isArray(page.database.fields) || !validDatabaseFormats(page.database))))) {
    throw new Error('无法打开当前版本的资料库')
  }
  validateTasks(workspace)
  validateFiles(workspace)
  return workspace
}

export async function saveWorkspace(spaceId: string, workspace: Workspace, expected?: Workspace) {
  if (web.hosted) return web.save(spaceId, workspace)
  if (isNative) {
    await invoke('save_workspace', { spaceId, contents: JSON.stringify(workspace, null, 2), expected: expected && JSON.stringify(expected) })
    return
  }
  const database = await browserDatabase()
  const path = workspaceKey(spaceId)
  if (!expected) {
    await database.put('state', workspace, path)
    return
  }
  const transaction = database.transaction('state', 'readwrite')
  if (JSON.stringify(await transaction.store.get(path)) !== JSON.stringify(expected)) {
    await transaction.done
    throw new Error('项目空间已被其他窗口修改，请重新打开后重试')
  }
  await Promise.all([transaction.store.put(workspace, path), transaction.done])
}

type WorkspaceUpdate = { spaceId: string; previous: Workspace; workspace: Workspace }

export async function saveWorkspacePair(updates: [WorkspaceUpdate, WorkspaceUpdate]) {
  if (web.hosted) throw new Error(translate('请在桌面端管理项目空间'))
  if (isNative) {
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
  if (saved == null) return { activeId: defaultSpaceId, spaces: [{ id: defaultSpaceId, name: translate(defaultSpaceName) }] }
  const catalog = (typeof saved === 'string' ? JSON.parse(saved) : saved) as SpaceCatalog
  if (!catalog || !Array.isArray(catalog.spaces) || catalog.spaces.some(space => !space ||
    typeof space.id !== 'string' || !/^[\w-]{1,64}$/.test(space.id) || typeof space.name !== 'string' || !space.name.trim() ||
    (space.syncId !== undefined && (typeof space.syncId !== 'string' || !/^[\w-]{1,64}$/.test(space.syncId) || space.syncId === defaultSpaceId)))) {
    throw new Error('无法读取项目空间列表')
  }
  if (catalog.spaceDeletions !== undefined && (!catalog.spaceDeletions || typeof catalog.spaceDeletions !== 'object' || Array.isArray(catalog.spaceDeletions) ||
    Object.entries(catalog.spaceDeletions).some(([id, deletion]) => !/^[\w-]{1,64}$/.test(id) || id === defaultSpaceId ||
      !deletion || deletion.space?.id !== id || typeof deletion.space.name !== 'string' || !deletion.space.name.trim() ||
      (deletion.space.icon !== undefined && (typeof deletion.space.icon !== 'string' || !/^[\w-]{1,64}$/.test(deletion.space.icon))) || !validDeletionPages(deletion.pages)))) {
    throw new Error('空间删除记录格式无效')
  }
  const ids = new Set(catalog.spaces.map(space => space.id))
  const syncedIds = new Set(catalog.spaces.map(space => space.syncId ?? space.id))
  const removed = catalog.removedSpaceIds
  if (!ids.has(defaultSpaceId) || !ids.has(catalog.activeId) || ids.size !== catalog.spaces.length || syncedIds.size !== catalog.spaces.length ||
    (removed !== undefined && (!Array.isArray(removed) || removed.some(id =>
      typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) || syncedIds.has(id))))) {
    throw new Error('项目空间列表不完整')
  }
  return catalog
}

export async function loadSpaces(): Promise<SpaceCatalog> {
  if (web.hosted) return parseSpaces(await web.catalog())
  const saved = isNative ? await invoke<string | null>('load_spaces') : await (await browserDatabase()).get('state', 'spaces')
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
  if (web.hosted) throw new Error(translate('请在桌面端管理项目空间'))
  if (isNative) {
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
  if (web.hosted && !newSpace) {
    sessionStorage.setItem('motion-web-space', activeId)
    return loadSpaces()
  }
  return updateSpaces(catalog => ({
    ...catalog,
    activeId,
    spaces: newSpace && !catalog.spaces.some(space => space.id === newSpace.id) ? [...catalog.spaces, newSpace] : catalog.spaces,
  }))
}

export async function deleteProjectSpace(spaceId: string, expected: Workspace, expectedName: string, deletion?: SpaceDeletion): Promise<SpaceCatalog> {
  if (web.hosted) throw new Error(translate('请在桌面端管理项目空间'))
  if (spaceId === defaultSpaceId) throw new Error('默认空间无法删除')
  function remove(catalog: SpaceCatalog, saved: unknown): SpaceCatalog {
    const space = catalog.spaces.find(item => item.id === spaceId)
    if (!space) throw new Error('找不到项目空间')
    if (space.name !== expectedName) throw new Error('空间名称已变化，请重新打开后确认删除。')
    const workspace = parseWorkspace(saved)
    if (!workspace) throw new Error('找不到项目空间的资料库')
    // 删除范围扩大到完整空间后，重试也不能接受用户确认后新写入的资料。
    if (JSON.stringify(workspace) !== JSON.stringify(expected)) throw new Error('项目空间已被其他窗口修改，请重新打开后重试')
    // 目录提交本身包含删除标记；本地文件清理中断也不会丢失待上传的删除意图。
    const identity = space.syncId ?? space.id
    const marker = deletion ?? { space: { id: identity, name: space.name, icon: space.icon }, pages: deletedWorkspacePages(workspace) }
    const previousDeletion = Object.hasOwn(catalog.spaceDeletions ?? {}, identity) ? catalog.spaceDeletions![identity] : undefined
    return {
      ...catalog,
      activeId: catalog.activeId === spaceId ? defaultSpaceId : catalog.activeId,
      spaces: catalog.spaces.filter(item => item.id !== spaceId),
      spaceDeletions: { ...catalog.spaceDeletions, [identity]: { ...marker, pages: mergeDeletionPages(previousDeletion?.pages, marker.pages) } },
    }
  }

  if (isNative) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const previous = await invoke<string | null>('load_spaces')
      const workspace = await invoke<string | null>('load_workspace', { spaceId })
      const next = remove(parseSpaces(previous), workspace)
      const removed = await invoke<boolean>('delete_project_space', {
        spaceId, previous, workspace, contents: JSON.stringify(next, null, 2),
      })
      if (removed) return next
    }
    throw new Error('项目空间正在更新，请重试')
  }

  const transaction = (await browserDatabase()).transaction('state', 'readwrite')
  const path = workspaceKey(spaceId)
  const [catalog, workspace] = await Promise.all([transaction.store.get('spaces'), transaction.store.get(path)])
  const next = remove(parseSpaces(catalog), workspace)
  await Promise.all([transaction.store.put(next, 'spaces'), transaction.store.delete(path), transaction.done])
  return next
}

export function saveSpaceDeletion(identity: string, deletion: SpaceDeletion) {
  return updateSpaces(catalog => {
    const previous = Object.hasOwn(catalog.spaceDeletions ?? {}, identity) ? catalog.spaceDeletions![identity] : undefined
    return { ...catalog, spaceDeletions: { ...catalog.spaceDeletions, [identity]: { ...deletion, pages: mergeDeletionPages(previous?.pages, deletion.pages) } } }
  })
}

export function saveSpaceDetails(id: string, details: SpaceDetails) {
  return updateSpaces(catalog => {
    if (!catalog.spaces.some(space => space.id === id)) throw new Error('找不到项目空间')
    return { ...catalog, spaces: catalog.spaces.map(space => space.id === id ? { ...space, name: details.name, icon: details.icon } : space) }
  })
}

export function saveSyncedSpace(space: ProjectSpace, expected?: ProjectSpace) {
  return updateSpaces(catalog => {
    if (Object.hasOwn(catalog.spaceDeletions ?? {}, space.syncId ?? space.id)) throw new Error('该空间已删除，请重试同步')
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
  if (web.hosted) {
    await web.request('put/' + id, blobBuffer(bytes))
  } else if (isNative) {
    await invokeBinary('write_asset', bytes, { 'x-motion-asset': id })
  } else {
    await (await browserDatabase()).put('assets', bytes, id)
  }
}

export async function readAsset(id: string): Promise<Uint8Array> {
  if (!safeAssetId(id)) throw new Error('附件 ID 无效')
  if (web.hosted) return new Uint8Array(await (await web.request('get/' + id)).arrayBuffer())
  if (isNative) {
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

export const downloadImageAsset = (id: string, filename: string) => invoke<boolean>('download_image', { id, filename })

export type NativeStorageSettings = { dataDirectory: string; theme: Theme }
export type LibraryCandidate = { directory: string; current: string | null; authorize: boolean }
export type LibraryDecision = { action: 'open'; expected: string; selected: string } | { action: 'separate'; expected: string }
type StorageStartup = (NativeStorageSettings | { candidate: LibraryCandidate; theme: Theme }) & { language?: LanguagePreference }
export const loadNativeStorage = (initialTheme: Theme, initialLanguage: LanguagePreference, choice?: LibraryDecision) =>
  invoke<StorageStartup>('load_storage_settings', { initialTheme, initialLanguage, choice })
export const saveMacLanguage = (language: LanguagePreference) => invoke<void>('save_mac_language', { language })
export const saveNativeTheme = (theme: Theme) => invoke<void>('save_theme', { theme })
export const changeDesktopDirectory = (directory: string) =>
  invoke<NativeStorageSettings>('change_data_directory', { directory })
export const chooseDataDirectory = (current: string) =>
  open({ title: translate('选择 Motion 数据目录'), directory: true, multiple: false, defaultPath: current })

export function chooseExportPath(filename: string, page = false) {
  const extension = /\.([a-z0-9]{1,12})$/i.exec(filename)?.[1].toLowerCase() || 'zip'
  return save({ title: translate(page ? '导出页面' : extension === 'zip' ? '导出 Motion 资料库' : '保存文件'), defaultPath: filename,
    filters: [{ name: extension === 'md' ? 'Markdown' : extension.toUpperCase(), extensions: [extension] }] })
}

export async function writeExport(path: string, archive: Blob) {
  await writeFile(path, new Uint8Array(await archive.arrayBuffer()))
}

// 启动失败时仅恢复当前目录授权，不执行迁移或重置资料库。
export async function reauthorizeStoreDirectory() {
  const directory = await open({ title: translate('重新授权资料目录'), directory: true, multiple: false })
  if (typeof directory !== 'string') return false
  await invoke('reauthorize_data_directory', { directory })
  return true
}
