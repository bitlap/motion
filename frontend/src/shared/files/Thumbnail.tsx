import { useEffect, useRef, useState, type ReactNode } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { isDesktop } from '../../platform/runtime'
import type { Asset } from '../data/model'
import { readFile } from './storage'

const cache = new Map<string, string>()
const queue = new Set<() => Promise<void>>()
const pending = new Map<string, Promise<string>>()
let active = 0

function drain() {
  while (active < 2 && queue.size) {
    const task = queue.values().next().value!
    queue.delete(task)
    active++
    void task().finally(() => { active--; drain() })
  }
}

// 仅解码已在本机的文件，按需下载仍由预览触发。缓存只保留缩小后的像素。
async function generate(id: string, asset: Asset, mime: string) {
  const limit = 64 * 1024 ** 2
  const windowsPDF = mime === 'application/pdf' && isDesktop && /win/i.test(navigator.platform)
  const blob = windowsPDF
    ? new Blob([await invoke<ArrayBuffer>('pdf_thumbnail', { id, size: asset.size, parts: asset.parts ?? [id] })], { type: 'image/png' })
    : new Blob([await readFile(id, asset, limit)], { type: mime })
  const url = URL.createObjectURL(blob)
  const media = mime.startsWith('video/') ? document.createElement('video') : new Image()
  let timer = 0
  try {
    await new Promise<void>((resolve, reject) => {
      timer = window.setTimeout(reject, 8000)
      media.onerror = reject
      if (media instanceof HTMLVideoElement) {
        media.muted = true
        media.playsInline = true
        media.preload = 'auto'
        media.onloadeddata = () => {
          if (media.duration > 0.2) media.currentTime = Math.min(1, media.duration / 3)
          else resolve()
        }
        media.onseeked = () => resolve()
      } else media.onload = () => resolve()
      media.src = url
    })
    const width = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth
    const height = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight
    if (!width || !height) throw new Error('无法读取文件')
    const scale = Math.min(1, 192 / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')!
    if (mime === 'application/pdf') {
      context.fillStyle = 'white'
      context.fillRect(0, 0, canvas.width, canvas.height)
    }
    context.drawImage(media, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/webp', 0.8)
  } finally {
    clearTimeout(timer)
    media.onerror = null
    media.removeAttribute('src')
    if (media instanceof HTMLVideoElement) media.load()
    URL.revokeObjectURL(url)
  }
}

export function Thumbnail({ id, asset, mime, children }: {
  id?: string; asset?: Asset; mime: string; children: ReactNode
}) {
  const ref = useRef<HTMLElement>(null)
  const key = id + ':' + mime
  const [result, setResult] = useState<{ key: string; src: string }>()
  const supported = id && asset && asset.size <= 64 * 1024 ** 2 && /^(image\/|video\/|application\/pdf$)/.test(mime)
  useEffect(() => {
    if (!supported || !ref.current || !id || !asset) return
    let visible = false
    async function load() {
      try {
        let src = cache.get(key)
        if (!src) {
          const job = pending.get(key) ?? generate(id!, asset!, mime).finally(() => pending.delete(key))
          pending.set(key, job)
          src = await job
        }
        cache.delete(key)
        cache.set(key, src)
        if (cache.size > 128) cache.delete(cache.keys().next().value!)
        if (visible) setResult({ key, src })
      } catch { /* 不支持的编码、损坏或尚未下载的文件保留类型图标。 */ }
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) { queue.add(load); drain() }
      else { queue.delete(load); setResult(undefined) }
    })
    observer.observe(ref.current)
    return () => { visible = false; observer.disconnect(); queue.delete(load) }
  }, [key, id, asset, mime, supported])
  if (!supported) return children
  return <i ref={ref} className="sf-thumbnail" aria-hidden="true">
    {result?.key === key ? <img src={result.src} alt="" draggable={false} /> : children}
  </i>
}
