import { isMobile } from '../../../platform/runtime'
import { shareFile } from '../../../platform/mobile/bridge'
import { save } from '@tauri-apps/plugin-dialog'
import { download } from '../../data/archive/archive'
import type { BoardShape } from '../../data/board'
import { blobBuffer, isDesktop, readAsset, writeExport } from '../../data/storage'
import { translate } from '../../i18n'
import { boardImageExtensions, boardImageTypes, type BoardAssets } from './board-images'
import { artworkBounds, boxesById } from './geometry'

const svgNamespace = 'http://www.w3.org/2000/svg'
const paint = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'opacity',
  'fill-opacity', 'stroke-opacity', 'font-family', 'font-weight', 'dominant-baseline', 'paint-order']

async function inlineImage(id: string, assets: BoardAssets) {
  const type = assets[id]?.type
  if (!type || !boardImageTypes.includes(type)) return
  const bytes = await readAsset(id)
  const reader = new FileReader()
  return new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(new Blob([blobBuffer(bytes)], { type }))
  })
}

async function serialize(element: SVGSVGElement, selected: BoardShape[], all: BoardShape[], assets: BoardAssets) {
  const bounds = artworkBounds(selected, 26, boxesById(all))
  const imageData = new Map<string, ReturnType<typeof inlineImage>>()
  const svg = document.createElementNS(svgNamespace, 'svg')
  svg.setAttribute('viewBox', `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`)
  svg.setAttribute('width', String(bounds.width))
  svg.setAttribute('height', String(bounds.height))
  const groups = new Map([...element.querySelectorAll<SVGGElement>('[data-shape-id]')].map(group => [group.dataset.shapeId, group]))
  await Promise.all(selected.map(async shape => {
    const group = groups.get(shape.id)
    if (!group) return
    const clone = group.cloneNode(true) as SVGGElement
    svg.append(clone)
    const children = [...clone.querySelectorAll<SVGElement>('*')]
    await Promise.all([...group.querySelectorAll<SVGElement>('*')].map(async (node, index) => {
      const target = children[index]
      if (node.classList.contains('board-hit-line')) {
        target.remove()
        return
      }
      const style = getComputedStyle(node)
      for (const property of paint) target.style.setProperty(property, style.getPropertyValue(property))
      if (node.localName === 'image' && shape.kind === 'image' && shape.asset) {
        let pending = imageData.get(shape.asset)
        if (!pending) {
          pending = inlineImage(shape.asset, assets)
          imageData.set(shape.asset, pending)
        }
        const data = await pending
        if (data) target.setAttribute('href', data)
        else target.remove()
      }
    }))
  }))
  return { bounds, blob: new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' }) }
}

export async function exportBoard(element: SVGSVGElement, shapes: BoardShape[], all: BoardShape[], assets: BoardAssets, format: 'png' | 'svg', pixelRatio: 1 | 2 = 2) {
  if (format === 'svg') return (await serialize(element, shapes, all, assets)).blob
  const { bounds, blob } = await serialize(element, shapes, all, assets)
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = Math.min(pixelRatio, 6000 / Math.max(bounds.width, bounds.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.ceil(bounds.width * scale))
    canvas.height = Math.max(1, Math.ceil(bounds.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(png => png ? resolve(png) : reject(new Error('PNG unavailable')), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function saveBoardImage(format: 'png' | 'svg', render: () => Promise<Blob>) {
  const filename = `${translate('画板')}.${format}`
  await saveImageFile(render, filename, format, translate('导出画板'))
}

export async function saveBoardOriginal(id: string, assets: BoardAssets) {
  const asset = assets[id]
  if (!asset || !boardImageTypes.includes(asset.type)) throw new Error('Image unavailable')
  const safeName = asset.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/^[. ]+|[. ]+$/g, '')
  const suffix = safeName.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toLowerCase()
  const preferred = boardImageExtensions[asset.type]
  const extension = suffix === 'jpeg' && asset.type === 'image/jpeg' ? 'jpeg' : preferred
  const stem = (suffix ? safeName.slice(0, -(suffix.length + 1)) : safeName).slice(0, 90)
  const portable = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(stem) ? `_${stem}` : stem
  const filename = `${portable || translate('图片')}.${extension}`
  await saveImageFile(async () => new Blob([blobBuffer(await readAsset(id))], { type: asset.type }), filename, extension, translate('保存原图'))
}

async function saveImageFile(render: () => Promise<Blob>, filename: string, extension: string, title: string) {
  if (isMobile) { await shareFile(await render(), filename); return }
  if (!isDesktop) { download(await render(), filename); return }
  const path = await save({ title, defaultPath: filename, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] })
  if (path) await writeExport(path, await render())
}
