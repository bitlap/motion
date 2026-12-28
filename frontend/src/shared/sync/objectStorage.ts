import { invoke } from '@tauri-apps/api/core'
import { blobBuffer } from '../data/storage'
import { invokeBinary } from '../../platform/binary'
import type { SyncStore } from './sync-spaces'

export type StorageProvider = 'cos' | 's3' | 'icloud'
export type StorageConfig = {
  provider: StorageProvider
  bucket: string
  region: string
  prefix: string
  endpoint: string
  pathStyle: boolean
}
export type StorageProfile = StorageConfig & { secretId: string; secretKey: string; token: string }
export type StorageConnections = { active: StorageProvider | null; cos: StorageConfig | null; s3: StorageConfig | null; icloud: StorageConfig | null; icloudStatus: ICloudStatus }
type ListPage = { items: string[]; next: string | null }

export type ICloudStatus = { available: boolean; scope: string | null; message: string; selected?: boolean }
import { supportsICloud } from '../../platform/runtime'
export { supportsICloud } from '../../platform/runtime'
const selectedICloud = 'motion-icloud-account'
const selectedProvider = 'motion-sync-provider'
export const providerLabel = { cos: '腾讯云 COS', s3: '自定义 S3', icloud: 'iCloud' }
export async function loadStorageConnections(): Promise<StorageConnections> {
  const [connections, status] = await Promise.all([
    invoke<Omit<StorageConnections, 'icloud' | 'icloudStatus'>>('storage_connections'),
    supportsICloud ? invoke<ICloudStatus>('icloud_status') : Promise.resolve<ICloudStatus>({ available: false, scope: null, message: '' }),
  ])
  const preference = supportsICloud ? localStorage.getItem(selectedProvider) : null
  const selected = preference === 'icloud' ? localStorage.getItem(selectedICloud) : null
  const icloud: StorageConfig | null = status.available && status.scope ? {
    provider: 'icloud', endpoint: status.scope, bucket: '', region: '', prefix: '', pathStyle: false,
  } : null
  const changed = !!selected && !!status.scope && selected !== status.scope
  return { ...connections, icloud, icloudStatus: { ...status, selected: preference === 'icloud', ...(changed ? { message: 'iCloud 账户已更改，请重新连接 iCloud 同步' } : {}) },
    active: preference === 'none' ? null : preference === 'icloud' ? (selected && icloud && !changed ? 'icloud' : null) : connections.active }
}
export async function saveStorageConfig(profile: StorageProfile): Promise<StorageConnections> {
  if (profile.provider === 'icloud') {
    if (!supportsICloud) throw new Error('iCloud 同步仅支持 Apple 原生应用。')
    const status = await invoke<ICloudStatus>('icloud_status')
    if (!status.available || !status.scope) throw new Error(status.message)
    if (status.scope !== profile.endpoint) throw new Error('iCloud 账户已更改，请重新连接 iCloud 同步')
    localStorage.setItem(selectedICloud, status.scope)
    localStorage.setItem(selectedProvider, 'icloud')
  } else {
    await invoke('storage_save_config', { profile })
    localStorage.removeItem(selectedICloud)
    localStorage.removeItem(selectedProvider)
  }
  return loadStorageConnections()
}
export async function disconnectStorage(provider: StorageProvider): Promise<StorageConnections> {
  if (provider === 'icloud') {
    localStorage.setItem(selectedProvider, 'none')
    localStorage.removeItem(selectedICloud)
  }
  else await invoke('storage_disconnect', { provider })
  return loadStorageConnections()
}
export const storageTarget = ({ provider, bucket, region, prefix, endpoint, pathStyle }: StorageConfig) =>
  provider === 'icloud' ? `icloud:${endpoint}` : provider === 'cos' ? `${bucket}/${region}/${prefix}` : `s3:${JSON.stringify([endpoint, bucket, region, prefix, pathStyle])}`
// 保留既有 COS 同步基线，并为每个 S3 目标分别保存同步记录。
export const storageSyncScope = (config: StorageConfig) => `${storageTarget(config)}/space-id-v1`
export const revealStorageSecrets = (config: StorageConfig) => invoke<Pick<StorageProfile, 'secretId' | 'secretKey'>>(
  'storage_reveal_secrets', { provider: config.provider, target: storageTarget(config) },
)
export const checkStorageAccess = (profile: StorageProfile) => invoke<void>('storage_check_config', { profile })

async function listKeys(target: string, space?: string) {
  const keys: string[] = []
  const seen = new Set<string>()
  let marker: string | null = null
  do {
    const page: ListPage = await invoke('storage_sync_list', { target, space, marker })
    keys.push(...page.items)
    marker = page.next
    if (marker) {
      if (seen.has(marker)) throw new Error('云同步列表分页异常')
      seen.add(marker)
    }
  } while (marker)
  return keys
}

export function extensionStore(config: StorageConfig, plugin: 'calendar' | 'clipboard'): SyncStore {
  const extension = 'extensions/v1/' + plugin
  return { ...storageSyncStore(config), listHeads: () => config.provider === 'icloud'
    ? invoke<string[]>('icloud_sync_list', { scope: config.endpoint, extension })
    : listKeys(storageTarget(config), extension) }
}

export function storageSyncStore(config: StorageConfig): SyncStore {
  const target = storageTarget(config)
  if (config.provider === 'icloud') {
    const scope = config.endpoint
    const get = async (key: string) => {
      try {
        const bytes = await invoke<ArrayBuffer | number[]>('icloud_sync_get', { scope, key })
        return bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : Uint8Array.from(bytes)
      } catch (failure) {
        if (failure && typeof failure === 'object' && 'objectMissing' in failure && failure.objectMissing === true) return undefined
        throw new Error(storageError(failure, '无法读取 iCloud 同步对象'))
      }
    }
    return {
      listHeads: () => invoke<string[]>('icloud_sync_list', { scope }),
      get,
      put: (key, bytes) => invoke<void>('icloud_sync_put', blobBuffer(bytes), { headers: {
        'x-motion-scope': scope, 'x-motion-key': encodeURIComponent(key),
      } }),
      hasAsset: async key => !!(await get(key)),
    }
  }
  return {
    async listHeads() {
      const spaces = await listKeys(target)
      const heads: string[] = []
      for (const space of spaces) heads.push(...await listKeys(target, space))
      return heads
    },
    async get(key) {
      try {
        const response = await invoke<ArrayBuffer | number[]>('storage_sync_get', { target, key })
        return new Uint8Array(response instanceof ArrayBuffer ? response : Uint8Array.from(response).buffer)
      } catch (failure) {
        if (failure && typeof failure === 'object' && 'objectMissing' in failure && failure.objectMissing === true) return undefined
        throw new Error(storageError(failure, '无法读取云端同步对象'))
      }
    },
    put(key, bytes) {
      return invokeBinary('storage_sync_put', bytes, { 'x-motion-target': target, 'x-motion-key': encodeURIComponent(key) })
    },
    hasAsset(key) {
      return invoke<boolean>('storage_sync_has_asset', { target, key })
    },
  }
}

export const storageError = (failure: unknown, fallback: string) =>
  typeof failure === 'string' ? failure
    : failure && typeof failure === 'object' && 'message' in failure && typeof failure.message === 'string' ? failure.message
    : fallback
