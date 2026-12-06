import { invoke } from '@tauri-apps/api/core'
import { blobBuffer } from '../data/storage'
import type { SyncStore } from './sync-spaces'

export type StorageProvider = 'cos' | 's3'
export type StorageConfig = {
  provider: StorageProvider
  bucket: string
  region: string
  prefix: string
  endpoint: string
  pathStyle: boolean
}
export type StorageProfile = StorageConfig & { secretId: string; secretKey: string; token: string }
export type StorageConnections = { active: StorageProvider | null; cos: StorageConfig | null; s3: StorageConfig | null }
type ListPage = { items: string[]; next: string | null }

export const providerLabel = { cos: '腾讯云 COS', s3: '自定义 S3' }
export const loadStorageConnections = () => invoke<StorageConnections>('storage_connections')
export const saveStorageConfig = (profile: StorageProfile) => invoke<StorageConnections>('storage_save_config', { profile })
export const disconnectStorage = (provider: StorageProvider) => invoke<StorageConnections>('storage_disconnect', { provider })
export const storageTarget = ({ provider, bucket, region, prefix, endpoint, pathStyle }: StorageConfig) =>
  provider === 'cos' ? `${bucket}/${region}/${prefix}` : `s3:${JSON.stringify([endpoint, bucket, region, prefix, pathStyle])}`
// Keep the existing COS baseline and separate each S3 destination.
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

export function storageSyncStore(config: StorageConfig): SyncStore {
  const target = storageTarget(config)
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
      return invoke<void>('storage_sync_put', blobBuffer(bytes), { headers: { 'x-motion-target': target, 'x-motion-key': encodeURIComponent(key) } })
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
