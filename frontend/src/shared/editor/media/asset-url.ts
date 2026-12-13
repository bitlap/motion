import { useEffect, useState } from 'react'
import type { Asset } from '../../data/model'
import { blobBuffer, readAsset } from '../../data/storage'

export type ImageAsset = Pick<Asset, 'name' | 'type'> & { id: string }

export function useAssetUrl(id: string | undefined, type: string | undefined) {
  const [result, setResult] = useState<{ id: string; url: string }>()
  useEffect(() => {
    if (!id) return
    let active = true
    let url = ''
    readAsset(id).then(bytes => {
      if (!active) return
      url = URL.createObjectURL(new Blob([blobBuffer(bytes)], { type }))
      setResult({ id, url })
    }).catch(() => {
      if (active) setResult({ id, url: '' })
    })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, type])
  return result?.id === id ? result?.url : undefined
}
