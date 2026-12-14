import { remarkUnderline } from '../../editor/text/underline'
import { readCodeMeta } from '../../editor/code/code-meta'
import { remarkMath } from '../../editor/text/remark-math'
import { MathSpan, remarkFormula } from '../../editor/text/Formula'
import { isMobile } from '../../../platform/runtime'
import { printDocument } from '../../../platform/mobile/bridge'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { invoke } from '@tauri-apps/api/core'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { pageMarkdown } from '../../data/archive/archive'
import { blockAssetIds, type Page, type Workspace } from '../../data/model'
import { cellFormatCss, displayCellValue, type CellFormat } from '../../data/cell-format'
import { readSheetTable } from '../../sheet/sheet'
import { blobBuffer, isDesktop, readAsset } from '../../data/storage'
import { MarkdownBoard } from '../../editor/board/BoardArtwork'

export type DocumentPrint = { page: Page; workspace: Workspace }

function formatPrintTable(root: HTMLElement, page: Page) {
  const database = page.database
  const sheet = page.sheet && page.blocks.length === 1 ? readSheetTable(page.blocks[0]) : undefined
  if (!database && !sheet) return
  // The standalone database is appended after any document blocks in pageMarkdown.
  const table = Array.from(root.querySelectorAll('table')).at(-1)
  if (!table) return
  for (const [r, row] of Array.from(table.rows).entries()) {
    for (const [c, cell] of Array.from(row.cells).entries()) {
      let format: CellFormat | undefined
      if (sheet) {
        const original = sheet.rows[r]?.[c]
        format = original?.format
        if (original && format?.number) {
          const shown = displayCellValue(original.text, format)
          if (shown !== original.text) cell.textContent = shown
        }
      }
      else if (database && r > 0) format = c === 0 ? database.titleFormat : database.fields[c - 1]?.format
      if (format) cell.style.cssText += ';' + cellFormatCss(format)
    }
  }
}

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
    void Promise.all([...blockAssetIds(print.page.blocks, false)].map(async id => {
      const asset = print.workspace.assets[id]
      if (!asset?.type.startsWith('image/')) return
      try {
        const bytes = await readAsset(id)
        if (mounted) urls.set(id, URL.createObjectURL(new Blob([blobBuffer(bytes)], { type: asset.type })))
      } catch { /* 附件不可用时仍保留图片说明。 */ }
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
      if (target.current) formatPrintTable(target.current, print.page)
      const inline = [...target.current?.querySelectorAll('img, svg image[href]') ?? []]
      await Promise.allSettled(inline.map(node => {
        if (node instanceof HTMLImageElement) return node.decode()
        const image = new Image()
        image.src = node.getAttribute('href') ?? ''
        return image.decode()
      }))
      if (target.current?.querySelector('.katex')) await window.document.fonts.ready
      if (!live) return
      try {
        if (isMobile) {
          await printDocument()
          actions.current.finish()
        } else if (isDesktop) {
          await invoke('print_document')
          if (live) {
            // 原生打印面板关闭时不一定触发浏览器的 afterprint 事件。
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
  }, [images, print])

  return createPortal(<article className="page-print" ref={target} aria-hidden="true">
    {images && <Markdown remarkPlugins={[remarkGfm, remarkMath, remarkFormula, remarkUnderline]} skipHtml
      urlTransform={url => url.startsWith('motion-asset:') ? images.get(url.slice(13)) ?? '' : defaultUrlTransform(url)}
      components={{
        span: MathSpan,
        pre: ({ node, children }) => {
          const data = node?.children[0]?.data
          const meta = data && 'meta' in data ? data.meta : undefined
          const { codeTitle } = readCodeMeta(typeof meta === 'string' ? meta : undefined)
          const code = <MarkdownBoard print images={images}>{children}</MarkdownBoard>
          return codeTitle ? <div><strong>{codeTitle}</strong>{code}</div> : code
        },
        img: ({ src, alt }) => src?.startsWith('blob:') ? <img src={src} alt={alt} /> : <span>{alt || src}</span>,
        a: ({ href, children }) => href ? <a href={href}>{children}</a> : <span>{children}</span>,
      }}>{pageMarkdown(print.page, print.workspace)}</Markdown>}
  </article>, window.document.body)
}
