import { isMacAppStore } from '../../../platform/runtime'
import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, Maximize2, Scan, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { Modal } from '../../ui/primitives'
import { downloadImageAsset, isDesktop, isMobile } from '../../data/storage'
import { exportFile } from '../../data/archive/export'
import { useAssetUrl, type ImageAsset } from './asset-url'

export type GalleryImage = { id: string; asset: ImageAsset; original?: ImageAsset; alt: string; caption?: string }
type Size = { width: number; height: number }

export function ImagePreview({ images, selected, select, close }: {
  images: GalleryImage[]; selected: number; select: (id: string) => void; close: () => void
}) {
  const t = useTranslation()
  const entry = images[selected]
  const url = useAssetUrl(entry.asset.id, entry.asset.type)
  const original = useAssetUrl(entry.original?.id, entry.original?.type)
  const firstFocus = useRef<HTMLButtonElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const center = useRef<{ x: number; y: number }>(undefined)
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number }>(undefined)
  const dragged = useRef(false)
  const [panning, setPanning] = useState(false)
  const [image, setImage] = useState<{ id: string; size: Size }>()
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 })
  const [zoom, setZoom] = useState<number>()
  const [downloading, setDownloading] = useState(false)
  const [downloadStatus, setDownloadStatus] = useState('')
  const intrinsic = image?.id === entry.asset.id ? image.size : undefined
  const fit = intrinsic?.width && intrinsic.height && viewport.width && viewport.height
    ? Math.min(1, Math.max(1, viewport.width - 48) / intrinsic.width, Math.max(1, viewport.height - 32) / intrinsic.height) : undefined
  const scale = zoom ?? fit
  const width = scale !== undefined && intrinsic ? scale * intrinsic.width : undefined
  const downloadUrl = entry.original ? original || (original === '' ? url : undefined) : url
  const downloadAsset = original && entry.original ? entry.original : entry.asset
  const downloadLabel = t(entry.original && original === '' ? '下载图片' : '下载原图')

  useLayoutEffect(() => {
    const element = stage.current
    if (!element) return
    const measure = () => setViewport(previous => element.clientWidth === previous.width && element.clientHeight === previous.height
      ? previous : { width: element.clientWidth, height: element.clientHeight })
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => { stage.current?.scrollTo(0, 0) }, [entry.id])

  useLayoutEffect(() => {
    const element = stage.current
    const point = center.current
    if (!element || !point) return
    center.current = undefined
    element.scrollLeft = point.x * element.scrollWidth - element.clientWidth / 2
    element.scrollTop = point.y * element.scrollHeight - element.clientHeight / 2
  }, [zoom])

  function changeZoom(next: number | undefined) {
    const element = stage.current
    if (next === zoom || !element) return
    center.current = {
      x: (element.scrollLeft + element.clientWidth / 2) / element.scrollWidth,
      y: (element.scrollTop + element.clientHeight / 2) / element.scrollHeight,
    }
    setZoom(next)
  }

  function stepZoom(direction: number) {
    if (scale === undefined) return
    changeZoom(Math.min(8, Math.max(.01, scale * (direction > 0 ? 1.25 : .8))))
  }

  function navigate(delta: number) {
    const next = images[selected + delta]
    if (!next) return
    center.current = undefined
    setZoom(undefined)
    select(next.id)
  }

  async function saveDownload() {
    if (!downloadUrl || downloading) return
    setDownloading(true)
    setDownloadStatus('')
    const extension = /^image\/([a-z0-9-]+)(?:\+\w+)?$/i.exec(downloadAsset.type)?.[1]
    const name = downloadAsset.name || t('图片')
    const filename = extension && !/\.[a-z0-9]{1,12}$/i.test(name) ? `${name}.${extension}` : name
    try {
      if (isMobile || isMacAppStore) {
        await exportFile(await (await fetch(downloadUrl)).blob(), filename)
      } else if (!await downloadImageAsset(downloadAsset.id, filename)) {
        setDownloadStatus(t('图片已下载，无法打开下载文件夹'))
      }
    } catch {
      setDownloadStatus(t('无法下载图片'))
    } finally {
      setDownloading(false)
    }
  }

  return <Modal title={t('预览图片')} className="image-preview-dialog" showClose={false} initialFocus={firstFocus} close={close}
    onKeyDown={event => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      switch (event.key) {
        case 'ArrowLeft': navigate(-1); break
        case 'ArrowRight': navigate(1); break
        case '+': case '=': stepZoom(1); break
        case '-': stepZoom(-1); break
        case '0': changeZoom(undefined); break
        case '1': changeZoom(1); break
        default: return
      }
      event.preventDefault()
    }}>
    <div className="image-preview-shell">
      <button ref={firstFocus} type="button" className="icon-button image-preview-close" aria-label={t('关闭预览')}
        title={t('关闭预览')} onClick={close}><X size={21} aria-hidden="true" /></button>
      <div ref={stage} className="image-preview-stage" data-panning={panning || undefined} aria-label={entry.alt}
        onClick={event => {
          if (!(event.target instanceof HTMLImageElement) && !dragged.current) close()
        }} onPointerDown={event => {
          dragged.current = false
          const element = event.currentTarget
          if (event.button !== 0 || element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight) return
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop }
          setPanning(true)
        }} onPointerMove={event => {
          const active = drag.current
          if (active?.id !== event.pointerId) return
          const x = event.clientX - active.x
          const y = event.clientY - active.y
          if (!dragged.current && Math.abs(x) + Math.abs(y) < 4) return
          if (!dragged.current) event.currentTarget.setPointerCapture(event.pointerId)
          dragged.current = true
          event.currentTarget.scrollTo(active.left - x, active.top - y)
        }} onPointerUp={() => { drag.current = undefined; setPanning(false) }}
        onPointerCancel={() => { drag.current = undefined; setPanning(false) }}
        onLostPointerCapture={() => { drag.current = undefined; setPanning(false) }}
        onPointerLeave={() => { if (!dragged.current) { drag.current = undefined; setPanning(false) } }}>
        <div className="image-preview-plane">
          {url ? <img key={entry.asset.id} src={url} alt={entry.alt} style={{ width, visibility: width === undefined ? 'hidden' : undefined }}
            draggable={false} onLoad={event => {
              const image = event.currentTarget
              setImage({ id: entry.asset.id, size: { width: image.naturalWidth, height: image.naturalHeight } })
            }} /> : <span>{t(url === '' ? '附件不可用' : '加载附件…')}</span>}
        </div>
      </div>
      <div className="image-preview-footer" onClick={event => { if (event.target === event.currentTarget) close() }}>
        {downloadStatus && <p className="image-preview-caption" role="status">{downloadStatus}</p>}
        {entry.caption && <p className="image-preview-caption">{entry.caption}</p>}
        <div className="image-preview-controls">
          {images.length > 1 && <>
            <button type="button" className="icon-button" aria-label={t('上一张图片')} title={t('上一张图片')} aria-disabled={selected === 0}
              onClick={event => { event.currentTarget.focus({ preventScroll: true }); navigate(-1) }}><ChevronLeft size={19} aria-hidden="true" /></button>
            <span className="image-preview-count">{selected + 1} / {images.length}</span>
            <button type="button" className="icon-button" aria-label={t('下一张图片')} title={t('下一张图片')} aria-disabled={selected === images.length - 1}
              onClick={event => { event.currentTarget.focus({ preventScroll: true }); navigate(1) }}><ChevronRight size={19} aria-hidden="true" /></button>
            <span className="image-toolbar-divider" aria-hidden="true" />
          </>}
          <button type="button" className="icon-button" aria-label={t('缩小')} title={t('缩小')} disabled={scale === undefined || scale <= .01}
            onClick={() => stepZoom(-1)}><ZoomOut size={18} aria-hidden="true" /></button>
          <span className="image-preview-scale">{scale === undefined ? '—' : Math.round(100 * scale) + '%'}</span>
          <button type="button" className="icon-button" aria-label={t('放大')} title={t('放大')} disabled={scale === undefined || scale >= 8}
            onClick={() => stepZoom(1)}><ZoomIn size={18} aria-hidden="true" /></button>
          <button type="button" className="icon-button" aria-label={t('实际大小')} title={t('实际大小')}
            onClick={() => changeZoom(1)}><Scan size={16} aria-hidden="true" /></button>
          <button type="button" className="icon-button" aria-label={t('适应窗口')} title={t('适应窗口')}
            onClick={() => changeZoom(undefined)}><Maximize2 size={15} aria-hidden="true" /></button>
          {downloadUrl && (isDesktop || isMobile
            ? <button type="button" className="icon-button" aria-label={downloadLabel} title={downloadLabel}
              disabled={downloading} aria-busy={downloading} onClick={() => { void saveDownload() }}><Download size={17} aria-hidden="true" /></button>
            : <a className="icon-button" aria-label={downloadLabel} title={downloadLabel} href={downloadUrl}
              download={downloadAsset.name}><Download size={17} aria-hidden="true" /></a>)}
        </div>
      </div>
    </div>
  </Modal>
}
