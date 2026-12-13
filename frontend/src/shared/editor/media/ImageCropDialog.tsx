import { useRef, useState, type PointerEvent } from 'react'
import { isImageCrop, type ImageCrop } from '../../data/model'
import { useTranslation } from '../../i18n'
import { Modal } from '../../ui/primitives'
import { useAssetUrl, type ImageAsset } from './asset-url'

const wholeImage: ImageCrop = { left: 0, top: 0, right: 1, bottom: 1 }
export const imageCorners = ['nw', 'ne', 'sw', 'se'] as const
export type ImageCorner = (typeof imageCorners)[number]
type CropHandle = ImageCorner | 'move'
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

function moveCrop(box: ImageCrop, handle: CropHandle, x: number, y: number) {
  if (handle === 'move') {
    const horizontal = clamp(x, -box.left, 1 - box.right)
    const vertical = clamp(y, -box.top, 1 - box.bottom)
    return { left: box.left + horizontal, right: box.right + horizontal, top: box.top + vertical, bottom: box.bottom + vertical }
  }
  const minimum = 0.04
  return {
    left: handle.endsWith('w') ? clamp(box.left + x, 0, box.right - minimum) : box.left,
    right: handle.endsWith('e') ? clamp(box.right + x, box.left + minimum, 1) : box.right,
    top: handle.startsWith('n') ? clamp(box.top + y, 0, box.bottom - minimum) : box.top,
    bottom: handle.startsWith('s') ? clamp(box.bottom + y, box.top + minimum, 1) : box.bottom,
  }
}

async function cropFile(image: HTMLImageElement, box: ImageCrop, name: string) {
  const { naturalWidth, naturalHeight } = image
  const x = Math.min(naturalWidth - 1, Math.round(box.left * naturalWidth))
  const y = Math.min(naturalHeight - 1, Math.round(box.top * naturalHeight))
  const width = Math.max(1, Math.round(box.right * naturalWidth) - x)
  const height = Math.max(1, Math.round(box.bottom * naturalHeight) - y)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return
  context.drawImage(image, x, y, width, height, 0, 0, width, height)
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (blob) return new File([blob], name.replace(/\.[^.]+$/, '') + '-cropped.png', { type: blob.type })
}

export function ImageCropDialog({ asset, current, source, save, close }: {
  asset: ImageAsset; current?: ImageCrop; source?: string; save: (box?: ImageCrop, file?: File) => Promise<void>; close: () => void
}) {
  const t = useTranslation()
  const loaded = useAssetUrl(source ? undefined : asset.id, asset.type)
  const url = source ?? loaded
  const image = useRef<HTMLImageElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<{ handle: CropHandle; box: ImageCrop; pointer: number; x: number; y: number; width: number; height: number }>(undefined)
  const [box, setBox] = useState(() => isImageCrop(current) ? current : wholeImage)
  const [ready, setReady] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const isWhole = box.left === 0 && box.top === 0 && box.right === 1 && box.bottom === 1

  function start(event: PointerEvent<HTMLElement>, handle: CropHandle) {
    const bounds = stage.current?.getBoundingClientRect()
    if (pending || drag.current || event.button !== 0 || !bounds?.width || !bounds.height) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { handle, box, pointer: event.pointerId, x: event.clientX, y: event.clientY, width: bounds.width, height: bounds.height }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current
    if (!active || active.pointer !== event.pointerId) return
    setBox(moveCrop(active.box, active.handle, (event.clientX - active.x) / active.width, (event.clientY - active.y) / active.height))
  }

  function stop(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer === event.pointerId) drag.current = undefined
  }

  async function apply() {
    if (!image.current?.naturalWidth || pending) return
    setPending(true)
    setError('')
    try {
      if (isWhole) await save()
      else {
        const file = await cropFile(image.current, box, asset.name)
        if (!file) throw new Error(t('无法裁剪图片'))
        await save(box, file)
      }
      close()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('无法裁剪图片'))
    } finally {
      setPending(false)
    }
  }

  return <Modal title={t('裁剪图片')} className="image-crop-dialog" close={() => { if (!pending) close() }}>
    {url ? <div className="image-crop-stage" ref={stage} onPointerMove={move} onPointerUp={stop}
      onPointerCancel={stop} onLostPointerCapture={stop}>
      <img ref={image} src={url} alt={asset.name} draggable={false} onLoad={() => setReady(true)}
        onError={() => { setReady(false); setError(t('附件不可用')) }} />
      {ready && <div className="image-crop-area" style={{
        left: `${box.left * 100}%`, top: `${box.top * 100}%`,
        width: `${(box.right - box.left) * 100}%`, height: `${(box.bottom - box.top) * 100}%`,
      }} onPointerDown={event => start(event, 'move')}>
        {imageCorners.map(corner => <button type="button" key={corner} data-corner={corner}
          className="image-crop-handle" aria-label={t('调整裁剪范围')} disabled={pending}
          onPointerDown={event => start(event, corner)} onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
            event.preventDefault()
            const delta = event.shiftKey ? 0.05 : 0.01
            const x = event.key === 'ArrowLeft' ? -delta : event.key === 'ArrowRight' ? delta : 0
            const y = event.key === 'ArrowUp' ? -delta : event.key === 'ArrowDown' ? delta : 0
            setBox(previous => moveCrop(previous, corner, x, y))
          }} />)}
      </div>}
    </div> : <p className="quiet-empty">{t(url === '' ? '附件不可用' : '加载附件…')}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="modal-actions">
      <button type="button" className="soft-button image-crop-reset" disabled={isWhole || pending} onClick={() => setBox(wholeImage)}>{t('恢复原图')}</button>
      <button type="button" className="soft-button" disabled={pending} onClick={close}>{t('取消')}</button>
      <button type="button" className="primary" disabled={!ready || pending || isWhole && !current} onClick={() => { void apply() }}>{t(pending ? '保存中' : '应用裁剪')}</button>
    </div>
  </Modal>
}
