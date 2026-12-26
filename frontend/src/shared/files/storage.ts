import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { readAsset, writeAsset } from '../data/storage'
import type { Asset } from '../data/model'
import { MAX_FILE, PART, collectFile } from './parts'

export async function storeFile(file: File, inline = false) {
  if (file.size > MAX_FILE) throw new Error('单个文件不能超过 1 GB')
  if (inline && file.size > 32 * 1024 ** 2) throw new Error('请将大图作为文件导入')
  const hash = sha256.create()
  const parts: string[] = []
  const step = inline ? Math.max(file.size, 1) : PART
  for (let offset = 0; offset < file.size || offset === 0; offset += step) {
    const bytes = new Uint8Array(await file.slice(offset, offset + step).arrayBuffer())
    if (bytes.length !== Math.min(step, file.size - offset)) throw new Error('文件内容校验失败')
    hash.update(bytes)
    const part = bytesToHex(sha256(bytes))
    await writeAsset(part, bytes)
    parts.push(part)
  }
  const asset: Asset = { name: file.name, type: file.type, size: file.size, ...(parts.length > 1 && { parts }) }
  return { id: bytesToHex(hash.digest()), asset }
}

export async function readFile(id: string, asset: Asset, limit: number) {
  return collectFile(id, asset, limit, readAsset)
}
