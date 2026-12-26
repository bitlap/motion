import { hashAsset, readAsset, writeAsset } from '../data/storage'
import type { Asset } from '../data/model'
import { verifyFile } from '../files/parts'
import type { SyncStore } from './sync-spaces'

export const downloadMode = (target: string) => 'motion-files-mode:' + target
export const pendingFile = (target: string, id: string) => 'motion-deferred:' + target + ':' + id
export type TransferProgress = (name: string, completed: number, total: number) => void

// 只对主动启用按需下载的设备推迟大文件。标记跟随连接，不写入文档快照。
export async function downloadParts(remote: SyncStore, storage: Storage, target: string, id: string, asset: Asset,
  progress?: TransferProgress, signal?: AbortSignal) {
  let done = 0
  await verifyFile(id, asset, async (part, size) => {
    if (signal?.aborted) throw new Error('下载已暂停')
    const existing = await readAsset(part).catch(() => undefined)
    if (existing?.length === size && await hashAsset(existing) === part) {
      progress?.(asset.name, ++done, asset.parts!.length)
      return existing
    }
    const data = await remote.get(`assets/${part}`)
    if (!data || data.length !== size || await hashAsset(data) !== part) throw new Error('云端附件校验失败')
    await writeAsset(part, data)
    progress?.(asset.name, ++done, asset.parts!.length)
    return data
  })
  storage.removeItem?.(pendingFile(target, id))
}

export async function uploadParts(remote: SyncStore, asset: Asset, progress?: TransferProgress) {
  let done = 0
  const seen = new Set<string>()
  for (const part of asset.parts!) {
    const path = `assets/${part}`
    // 同一份大文件修改名称或被多个文档引用时，不重复从磁盘读回全部内容。
    if (!seen.has(part) && !await remote.hasAsset(path)) {
      const bytes = await readAsset(part)
      if (!bytes || await hashAsset(bytes) !== part) throw new Error('本机附件校验失败')
      await remote.put(path, bytes)
    }
    seen.add(part)
    progress?.(asset.name, ++done, asset.parts!.length)
  }
}
