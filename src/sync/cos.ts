import { invoke } from '@tauri-apps/api/core'
import { blobBuffer } from '../data/storage'
import type { SyncStore } from './sync-spaces'

export type CosConfig = { bucket: string; region: string; prefix: string }
export type CosProfile = CosConfig & { secretId: string; secretKey: string; token: string }
type ListPage = { items: string[]; next: string | null }

export const loadCosConfig = () => invoke<CosConfig | null>('cos_config')
export const saveCosConfig = (profile: CosProfile) => invoke<CosConfig>('cos_save_config', { profile })
export const disconnectCos = () => invoke<void>('cos_disconnect')
export const cosTarget = (config: CosConfig) => `${config.bucket}/${config.region}/${config.prefix}`
// Keep the local baseline separate from older COS layouts at the same prefix.
export const cosSyncScope = (config: CosConfig) => `${cosTarget(config)}/space-id-v1`
export const revealCosSecrets = (config: CosConfig) => invoke<Pick<CosProfile, 'secretId' | 'secretKey'>>(
  'cos_reveal_secrets', { target: cosTarget(config) },
)
export const checkCosAccess = (config: CosConfig) => invoke<ListPage>('cos_sync_list', { target: cosTarget(config) })

async function listKeys(target: string, space?: string) {
  const keys: string[] = []
  const seen = new Set<string>()
  let marker: string | null = null
  do {
    const page: ListPage = await invoke('cos_sync_list', { target, space, marker })
    keys.push(...page.items)
    marker = page.next
    if (marker) {
      if (seen.has(marker)) throw new Error('COS 同步列表分页异常')
      seen.add(marker)
    }
  } while (marker)
  return keys
}

export function cosSyncStore(config: CosConfig): SyncStore {
  const target = cosTarget(config)
  return {
    async listHeads() {
      const spaces = await listKeys(target)
      const heads: string[] = []
      for (const space of spaces) heads.push(...await listKeys(target, space))
      return heads
    },
    async get(key) {
      try {
        const response = await invoke<ArrayBuffer | number[]>('cos_sync_get', { target, key })
        return new Uint8Array(response instanceof ArrayBuffer ? response : Uint8Array.from(response).buffer)
      } catch (failure) {
        if (failure && typeof failure === 'object' && 'objectMissing' in failure && failure.objectMissing === true) return undefined
        throw new Error(cosError(failure, '无法读取 COS 同步对象'))
      }
    },
    put(key, bytes) {
      return invoke<void>('cos_sync_put', blobBuffer(bytes), { headers: { 'x-motion-target': target, 'x-motion-key': encodeURIComponent(key) } })
    },
    hasAsset(key) {
      return invoke<boolean>('cos_sync_has_asset', { target, key })
    },
  }
}

export const cosError = (failure: unknown, fallback: string) =>
  typeof failure === 'string' ? failure
    : failure && typeof failure === 'object' && 'message' in failure && typeof failure.message === 'string' ? failure.message
    : fallback
