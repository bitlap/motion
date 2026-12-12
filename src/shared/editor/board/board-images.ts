import { useEffect, useState } from 'react'
import { boardAssetIds, type BoardShape } from '../../data/board'
import type { Asset } from '../../data/model'
import { blobBuffer, readAsset } from '../../data/storage'

export const boardImageExtensions: Readonly<Record<string, string>> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/bmp': 'bmp',
}
export const boardImageTypes = Object.keys(boardImageExtensions)
export type BoardAssets = Record<string, Asset>

export function useBoardImages(shapes: BoardShape[], assets?: BoardAssets) {
  const entries = [...boardAssetIds(shapes)].sort().flatMap(id => {
    const type = assets?.[id]?.type
    return type && boardImageTypes.includes(type) ? [id + ':' + type] : []
  }).join(',')
  const [images, setImages] = useState<Map<string, string>>(() => new Map())
  useEffect(() => {
    if (!entries) {
      setImages(previous => previous.size ? new Map() : previous)
      return
    }
    let live = true
    const urls = new Map<string, string>()
    void Promise.all(entries.split(',').map(async entry => {
      const [id, type] = entry.split(':')
      try {
        const bytes = await readAsset(id)
        if (live) urls.set(id, URL.createObjectURL(new Blob([blobBuffer(bytes)], { type })))
      } catch { /* Keep a placeholder for unavailable attachments. */ }
    })).then(() => { if (live) setImages(urls) })
    return () => {
      live = false
      for (const url of urls.values()) URL.revokeObjectURL(url)
    }
  }, [entries])
  return images
}

export async function imageDimensions(file: File) {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return { width: image.naturalWidth, height: image.naturalHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}
