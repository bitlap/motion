import { useState } from 'react'
import { Download, LoaderCircle } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { isNative } from '../../../platform/runtime'
import { useTranslation } from '../../i18n'
import { imageType } from '../../data/image-type'

async function download(src: string) {
  const address = new URL(src)
  if (address.protocol === 'http:') address.protocol = 'https:'
  if (address.protocol !== 'https:' || address.username || address.password || address.port) throw new Error()
  if (isNative) return new Uint8Array(await invoke<ArrayBuffer>('fetch_document_image', { url: address.href }))
  const response = await fetch(address, {
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(25000),
  })
  if (!response.ok || !response.body) throw new Error()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  const reader = response.body.getReader()
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > 20 * 1024 * 1024) {
      await reader.cancel()
      throw new Error()
    }
    chunks.push(value)
  }
  // 直接合并已经限长的响应，避免通过 Blob 再做一次异步读回。
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

export function RemoteImage({ src, alt, save }: { src: string; alt: string; save?: (file: File) => Promise<void> }) {
  const t = useTranslation()
  const [failed, setFailed] = useState(false)
  const [status, setStatus] = useState<'idle' | 'saving' | 'error'>('idle')
  const label = t('保存到本地')
  return <span className="remote-image">
    {failed ? <span className="inline-missing">{alt ? t('无法加载图片：{0}', alt) : t('无法加载图片')}</span>
      : <img className="note-image" src={src.replace(/^http:/i, 'https:')} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
    {save && /^https?:\/\//i.test(src) && <button type="button" title={label} aria-label={label}
      disabled={status === 'saving'} onMouseDown={event => event.preventDefault()}
      onClick={async event => {
        event.preventDefault()
        event.stopPropagation()
        setStatus('saving')
        try {
          const data = await download(src)
          const type = imageType(data)
          if (!type) throw new Error()
          const file = new File([data], 'image.' + type.slice(6), { type })
          if (typeof createImageBitmap === 'function') (await createImageBitmap(file)).close()
          await save(file)
          setStatus('idle')
        } catch { setStatus('error') }
      }}>{status === 'saving' ? <LoaderCircle size={15} /> : <Download size={15}/>}</button>}
    {status === 'error' && <span className="inline-missing" role="alert">{t('保存失败，已保留外链')}</span>}
  </span>
}
