import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { AlignCenter, AlignLeft, AlignRight, Captions, Crop } from 'lucide-react'
import type { Block, ImageAlignment, ImageCrop } from '../../data/model'
import { useTranslation } from '../../i18n'
import type { BlockDragHandlers } from '../blocks/block-drag'
import { ImageCropDialog, imageCorners, type ImageCorner } from './ImageCropDialog'
import type { ImageAsset } from './asset-url'

type ImageSettings = Pick<Block, 'imageWidth' | 'imageCaption' | 'imageAlign'>
export type ImageLayout = ImageSettings & Pick<Block, 'imageOriginal' | 'imageCrop'> & {
  change: (patch: ImageSettings) => void
  crop: (box?: ImageCrop, file?: File) => Promise<void>
  dragEvents: BlockDragHandlers
}
const alignments = [
  { id: 'left', label: '左对齐', icon: AlignLeft },
  { id: 'center', label: '居中对齐', icon: AlignCenter },
  { id: 'right', label: '右对齐', icon: AlignRight },
] as const satisfies readonly { id: ImageAlignment; label: string; icon: typeof AlignLeft }[]

const minimumWidth = 64
const clampWidth = (width: number, maximum: number) =>
  Math.round(Math.max(Math.min(minimumWidth, maximum), Math.min(maximum, width)))

export function DocumentImage({ src, alt, layout, original }: {
  src: string; alt: string; layout: ImageLayout; original?: ImageAsset
}) {
  const t = useTranslation()
  const figure = useRef<HTMLElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const selectImage = useRef<HTMLButtonElement>(null)
  const captionToggle = useRef<HTMLButtonElement>(null)
  const captionInput = useRef<HTMLInputElement>(null)
  const cancelled = useRef(false)
  const drag = useRef<{ pointer: number; handle: ImageCorner; x: number; y: number; width: number; height: number; max: number }>(undefined)
  const [bounds, setBounds] = useState({ width: 0, max: 0 })
  const [dragWidth, setDragWidth] = useState<number>()
  const [caption, setCaption] = useState<string>()
  const [cropping, setCropping] = useState(false)
  const editingCaption = caption !== undefined
  const width = dragWidth ?? layout.imageWidth
  const alignment = layout.imageAlign ?? 'left'

  useLayoutEffect(() => {
    const picture = image.current
    const row = figure.current?.parentElement
    if (!picture || !row) return
    const measure = () => {
      const width = picture.clientWidth
      const max = row.clientWidth
      setBounds(previous => width === previous.width && max === previous.max ? previous : { width, max })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(picture)
    observer.observe(row)
    measure()
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (editingCaption) captionInput.current?.focus({ preventScroll: true })
  }, [editingCaption])

  function startResize(event: PointerEvent<HTMLDivElement>, handle: ImageCorner) {
    const height = image.current?.clientHeight
    if (event.button !== 0 || drag.current || !bounds.width || !bounds.max || !height) return
    event.preventDefault()
    const target = handle === 'se' ? event.currentTarget : selectImage.current
    target?.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointer: event.pointerId, handle, x: event.clientX, y: event.clientY, width: bounds.width, height, max: bounds.max }
    setDragWidth(bounds.width)
  }

  function resize(event: PointerEvent<HTMLDivElement>, finish = false) {
    const active = drag.current
    if (!active || active.pointer !== event.pointerId) return
    const horizontal = (event.clientX - active.x) * (active.handle.endsWith('w') ? -1 : 1)
    const vertical = (event.clientY - active.y) * active.width / active.height * (active.handle.startsWith('n') ? -1 : 1)
    const horizontalResize = horizontal * (alignment === 'center' ? 2 : 1)
    const delta = Math.abs(vertical) > Math.abs(horizontalResize) ? vertical : horizontalResize
    const next = clampWidth(active.width + delta, active.max)
    if (!finish) { setDragWidth(next); return }
    drag.current = undefined
    setDragWidth(undefined)
    if (next !== active.width) layout.change({ imageWidth: next })
  }

  function cancelResize(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer !== event.pointerId) return
    drag.current = undefined
    setDragWidth(undefined)
  }

  function startCaption() {
    cancelled.current = false
    setCaption(layout.imageCaption ?? '')
  }

  const resizeEvents = {
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => resize(event),
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => resize(event, true),
    onPointerCancel: cancelResize,
    onLostPointerCapture: cancelResize,
  }

  return <figure ref={figure} className="document-image" style={{ width }} data-sized={width !== undefined || undefined} data-align={alignment}
    data-resizing={dragWidth !== undefined || undefined}>
    <div className="document-image-stage">
      <button ref={selectImage} type="button" className="image-select" aria-label={t('预览图片')} {...layout.dragEvents}>
        <img ref={image} className="note-image" src={src} alt={alt} loading="lazy" draggable={false} />
      </button>
      <div className="document-image-tools" role="group" aria-label={t('图片操作')}>
        <button type="button" className="icon-button" aria-label={t('裁剪图片')} title={t('裁剪图片')} disabled={!original}
          onClick={() => setCropping(true)}><Crop size={16} aria-hidden="true" /></button>
        <button ref={captionToggle} type="button" className="icon-button" aria-label={t('编辑图片描述')}
          title={t('编辑图片描述')} onClick={startCaption}><Captions size={15} aria-hidden="true" /></button>
        <span className="image-toolbar-divider" aria-hidden="true" />
        {alignments.map(({ id, label, icon: Icon }) => <button type="button" className="icon-button" key={id}
          aria-label={t(label)} title={t(label)} aria-pressed={alignment === id}
          onClick={() => { if (alignment !== id) layout.change({ imageAlign: id }) }}><Icon size={16} aria-hidden="true" /></button>)}
      </div>
      {!!bounds.max && !!bounds.width && <>
        {imageCorners.filter(corner => corner !== 'se').map(corner => <div className="image-resize-handle" key={corner}
          data-corner={corner} aria-hidden="true" onPointerDown={event => startResize(event, corner)} {...resizeEvents} />)}
        <div className="image-resize-handle" data-corner="se" role="slider" tabIndex={0}
          aria-label={t('调整图片宽度')} title={t('调整图片宽度')} aria-valuemin={Math.min(minimumWidth, bounds.max)}
          aria-valuemax={bounds.max} aria-valuenow={dragWidth ?? bounds.width} onPointerDown={event => startResize(event, 'se')}
          {...resizeEvents} onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const delta = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 40 : 10)
            const next = clampWidth(event.key === 'Home' ? minimumWidth : event.key === 'End' ? bounds.max : bounds.width + delta, bounds.max)
            if (next !== bounds.width) layout.change({ imageWidth: next })
          }} />
      </>}
    </div>
    {(editingCaption || layout.imageCaption) && <figcaption className="image-caption">
      {editingCaption ? <input ref={captionInput} value={caption} aria-label={t('图片描述')} placeholder={t('添加图片描述')}
        onChange={event => setCaption(event.target.value)} onBlur={event => {
          const next = event.currentTarget.value.trim() || undefined
          if (!cancelled.current && next !== layout.imageCaption) layout.change({ imageCaption: next })
          setCaption(undefined)
        }} onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || !['Escape', 'Enter'].includes(event.key)) return
          event.preventDefault()
          event.stopPropagation()
          cancelled.current = event.key === 'Escape'
          captionToggle.current?.focus({ preventScroll: true })
        }} /> : <button type="button" onClick={startCaption}>{layout.imageCaption}</button>}
    </figcaption>}
    {cropping && original && <ImageCropDialog asset={original} current={layout.imageCrop}
      source={layout.imageOriginal ? undefined : src} save={layout.crop} close={() => setCropping(false)} />}
  </figure>
}
