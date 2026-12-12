import { isIOS } from '../../platform/runtime'
import { printDocument } from '../../platform/ios/bridge'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { invoke } from '@tauri-apps/api/core'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { pageMarkdown } from '../data/archive'
import { blockAssetIds, type Page, type Workspace } from '../data/model'
import { blobBuffer, isDesktop, readAsset } from '../data/storage'
import { MarkdownBoard } from '../editor/board/BoardArtwork'

export type DocumentPrint = { page: Page; workspace: Workspace }

export function PagePrint({ document: print, failed, finish }: {
  document: DocumentPrint; failed: () => void; finish: () => void
}) {
  const target = useRef<HTMLElement>(null)
  const [images, setImages] = useState<Map<string, string>>()
  const actions = useRef({ failed, finish })
  actions.current = { failed, finish }

  useEffect(() => {
    let mounted = true
    const urls = new Map<string, string>()
    void Promise.all([...blockAssetIds(print.page.blocks)].map(async id => {
      const asset = print.workspace.assets[id]
      if (!asset?.type.startsWith('image/')) return
      try {
        const bytes = await readAsset(id)
        if (mounted) urls.set(id, URL.createObjectURL(new Blob([blobBuffer(bytes)], { type: asset.type })))
      } catch { /* The image caption is still available for an unavailable attachment. */ }
    })).then(() => { if (mounted) setImages(urls) })
    return () => { mounted = false; for (const url of urls.values()) URL.revokeObjectURL(url) }
  }, [print])

  useEffect(() => {
    if (!images) return
    let live = true
    const done = () => actions.current.finish()
    window.addEventListener('afterprint', done)
    window.document.body.classList.add('printing-page')
    async function start() {
      const inline = [...target.current?.querySelectorAll('img, svg image[href]') ?? []]
      await Promise.allSettled(inline.map(node => {
        if (node instanceof HTMLImageElement) return node.decode()
        const image = new Image()
        image.src = node.getAttribute('href') ?? ''
        return image.decode()
      }))
      if (!live) return
      try {
        if (isIOS) {
          await printDocument()
          actions.current.finish()
        } else if (isDesktop) {
          await invoke('print_document')
          if (live) {
            // Native print sheets may close without a browser afterprint event.
            window.addEventListener('pointerdown', done, { once: true })
            window.addEventListener('keydown', done, { once: true })
          }
        } else window.print()
      } catch { actions.current.failed() }
    }
    void start()
    return () => {
      live = false
      window.document.body.classList.remove('printing-page')
      window.removeEventListener('afterprint', done)
      window.removeEventListener('pointerdown', done)
      window.removeEventListener('keydown', done)
    }
  }, [images])

  return createPortal(<article className="page-print" ref={target} aria-hidden="true">
    {images && <Markdown remarkPlugins={[remarkGfm]} skipHtml
      urlTransform={url => url.startsWith('motion-asset:') ? images.get(url.slice(13)) ?? '' : defaultUrlTransform(url)}
      components={{
        pre: ({ children }) => <MarkdownBoard print images={images}>{children}</MarkdownBoard>,
        img: ({ src, alt }) => src?.startsWith('blob:') ? <img src={src} alt={alt} /> : <span>{alt || src}</span>,
        a: ({ href, children }) => href ? <a href={href}>{children}</a> : <span>{children}</span>,
      }}>{pageMarkdown(print.page, print.workspace)}</Markdown>}
  </article>, window.document.body)
}
