import type { Asset } from '../data/model'
import { downloadParts, pendingFile, type TransferProgress } from '../sync/file-transfer'
import { loadStorageConnections, storageSyncScope, storageSyncStore } from '../sync/objectStorage'

export function isDeferred(id: string) {
  return Object.keys(localStorage).some(key => key.startsWith('motion-deferred:') && key.endsWith(':' + id))
}

export async function ensureOffline(id: string, asset: Asset, progress?: TransferProgress, signal?: AbortSignal) {
  // 已在本机的文件断网也应能打开，不依赖云端配置读取成功。
  if (!isDeferred(id)) return
  const connections = await loadStorageConnections()
  const config = connections.active && connections[connections.active]
  if (!config || !asset.parts) return
  const target = storageSyncScope(config)
  if (localStorage.getItem(pendingFile(target, id))) {
    await downloadParts(storageSyncStore(config), localStorage, target, id, asset, progress, signal)
  }
}
