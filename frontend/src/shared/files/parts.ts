import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { Asset, Workspace } from '../data/model'

export const PART = 8 * 1024 * 1024
export const MAX_FILE = 1024 ** 3
export const FILES_ID = 'motion-files-root'

export function validateFiles(workspace: Workspace) {
  for (const asset of Object.values(workspace.assets)) {
    if (asset.parts === undefined) continue
    if (!Array.isArray(asset.parts) || !Number.isSafeInteger(asset.size) || asset.size <= PART ||
      asset.size > MAX_FILE || asset.parts.length !== Math.ceil(asset.size / PART) ||
      !asset.parts.every(id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id))) throw new Error('文件分片无效')
  }
  const nodes = new Map(workspace.pages.map(page => [page.id, page]))
  for (const page of workspace.pages) {
    if (page.fileKind === undefined) continue
    const validContent = (blocks: typeof page.blocks) => page.fileKind === 'folder' ? blocks.length === 0 :
      page.fileKind === 'file' && blocks.length === 1 && blocks[0]?.kind === 'file' &&
      !!blocks[0].asset && Object.hasOwn(workspace.assets, blocks[0].asset)
    if (page.id === workspace.homeId || page.row || page.database || page.sheet ||
        !validContent(page.blocks) || page.versions?.some(v => !validContent(v.blocks))) throw new Error('文件记录无效')
    let parent = page.parentId
    const seen = new Set([page.id])
    while (parent) {
      const folder = nodes.get(parent)
      if (!folder || folder.fileKind !== 'folder' || seen.has(parent)) throw new Error('文件记录无效')
      seen.add(parent)
      parent = folder.parentId
    }
  }
}

export function physicalIds(workspace: Workspace) {
  return new Set(Object.entries(workspace.assets).flatMap(([id, asset]) => asset.parts ?? [id]))
}

// 文件摘要独立于切分方式。断点仅以已落盘且通过校验的分片为准。
export async function verifyFile(id: string, asset: Asset, load: (part: string, size: number) => Promise<Uint8Array>) {
  const hash = sha256.create()
  let remaining = asset.size
  for (const part of asset.parts ?? [id]) {
    const n = asset.parts ? Math.min(PART, remaining) : remaining
    const bytes = await load(part, n)
    if (bytes.length !== n || bytesToHex(sha256(bytes)) !== part) throw new Error('文件分片校验失败')
    hash.update(bytes)
    remaining -= n
  }
  if (remaining || bytesToHex(hash.digest()) !== id) throw new Error('文件内容校验失败')
}

export async function collectFile(id: string, asset: Asset, limit: number, read: (id: string) => Promise<Uint8Array>) {
  if (asset.size > limit) throw new Error('文件过大，请另存为')
  const data = new Uint8Array(asset.size)
  let offset = 0
  await verifyFile(id, asset, async part => {
    const bytes = await read(part)
    data.set(bytes, offset)
    offset += bytes.length
    return bytes
  })
  return data
}

export const fileSize = (n: number) => n < 1024 ? n + ' B' : n < 1024 ** 2 ? Math.ceil(n / 1024) + ' KB' : (n / 1024 ** 2).toFixed(1) + ' MB'
