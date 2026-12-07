import type { BoardBoxKind } from '../../data/board'

const fontFamily = '"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'
const fontWeight = 560
const shapeText = { fontFamily, fontWeight, fontSize: 16, lineHeight: 21 }
const connectorText = { fontFamily, fontWeight, fontSize: 14, lineHeight: 18 }

export function boardLabelArea(kind: BoardBoxKind | 'arrow', width: number, height: number) {
  if (kind === 'arrow') return { width: 150, height: connectorText.lineHeight * 2, text: connectorText }
  return {
    width: Math.max(shapeText.fontSize, width * (kind === 'diamond' ? .55 : kind === 'ellipse' ? .76 : 1) - 20),
    height: Math.max(shapeText.lineHeight, height * (kind === 'diamond' ? .62 : 1) - 10),
    text: shapeText,
  }
}

type LabelArea = ReturnType<typeof boardLabelArea>
type Measure = (text: string) => { width: number; left: number; right: number; ascent: number; descent: number }
let context: CanvasRenderingContext2D | null | undefined

function textMeasure(text: LabelArea['text']): Measure {
  context ??= document.createElement('canvas').getContext('2d')
  const canvas = context
  if (canvas) {
    canvas.font = `${text.fontWeight} ${text.fontSize}px ${text.fontFamily}`
    canvas.textAlign = 'center'
    canvas.textBaseline = 'alphabetic'
  }
  return value => {
    const metrics = canvas?.measureText(value)
    return {
      width: metrics?.width ?? Array.from(value).length * text.fontSize,
      left: metrics?.actualBoundingBoxLeft ?? 0,
      right: metrics?.actualBoundingBoxRight ?? 0,
      ascent: metrics?.actualBoundingBoxAscent ?? text.fontSize * .8,
      descent: metrics?.actualBoundingBoxDescent ?? text.fontSize * .2,
    }
  }
}

function* wrapLabel(label: string, width: number, measure: Measure) {
  for (const paragraph of label.split(/\r\n?|\n/)) {
    let line = ''
    for (const word of paragraph.match(/\s+|\S+/gu) ?? []) {
      if (measure(line + word).width <= width) { line += word; continue }
      if (line.trim()) yield line.trimEnd()
      if (!word.trim()) { line = ''; continue }
      line = ''
      for (const character of word) {
        if (line && measure(line + character).width > width) {
          yield line
          line = ''
        }
        line += character
      }
    }
    yield line.trimEnd()
  }
}

export function boardLabelLines(label: string, area: LabelArea) {
  const measure = textMeasure(area.text)
  const step = area.text.lineHeight
  const limit = Math.floor(area.height / step)
  const lines: string[] = []
  for (const line of wrapLabel(label, area.width, measure)) {
    if (lines.length < limit) { lines.push(line); continue }
    const last = Array.from(lines[limit - 1])
    while (last.length && measure(last.join('') + '…').width > area.width) last.pop()
    lines[limit - 1] = last.join('') + '…'
    break
  }

  // Center the glyphs themselves so differences between system fonts do not shift the label.
  const measured = lines.map(line => measure(line || '字'))
  const top = Math.min(...measured.map(({ ascent }, index) => index * step - ascent))
  const bottom = Math.max(...measured.map(({ descent }, index) => index * step + descent))
  const middle = (top + bottom) / 2
  return lines.map((line, index) => ({
    text: line,
    x: (measured[index].left - measured[index].right) / 2,
    y: index * step - middle,
  }))
}
