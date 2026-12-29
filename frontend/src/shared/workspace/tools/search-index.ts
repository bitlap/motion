import { invoke } from '@tauri-apps/api/core'
import { isMacDesktop } from '../../../platform/runtime'
import type { Asset, Page, ProjectSpace } from '../../data/model'
import type { Task } from '../../tasks/tasks'
import { textFile } from '../../files/text-formats'
import { readFile } from '../../files/storage'

export const normalize = (text: string) => text.normalize('NFKC').toLocaleLowerCase()
export const kinds = {
  all: '全部',
  doc: '文档',
  task: '待办',
  sheet: '表格',
  database: '多维表格',
  file: '文件',
  image: '图片',
  code: '代码块',
  board: '画板',
}

export function parseSearch(query: string, kind: string, literal = false) {
  const words = normalize(query).match(/(?:[^\s"]|"[^"]*")+/g) ?? []
  const terms = new Set<string>()
  const filters = new Map<string, string>()
  if (!literal && kind !== 'all') filters.set('type', kind)
  for (const word of words) {
    const match = !literal && /^(type|space|in|ext|lang|after|before|is|has):(.+)$/.exec(word)
    if (match) filters.set(match[1], match[2].replaceAll('"', ''))
    else if (!literal && word.replaceAll('"', '')) terms.add(word.replaceAll('"', ''))
  }
  if (literal) for (const term of normalize(query).trim().split(/\s+/)) if (term) terms.add(term)
  return { terms: [...terms], filters }
}

export function accepts(page: Page, space: ProjectSpace, filters: Map<string, string>, path: string, task?: Task) {
  for (const [key, value] of filters) {
    switch (key) {
      case 'space':
        if (!normalize(space.name).includes(value)) return false
        break
      case 'in':
        if (!normalize(path).includes(value)) return false
        break
      case 'ext':
        if (!page.fileKind || !normalize(page.title).endsWith('.' + value.replace(/^\./, ''))) return false
        break
      case 'after':
        if (!(Date.parse(page.updatedAt) >= Date.parse(value + 'T00:00:00'))) return false
        break
      case 'before':
        if (!(Date.parse(page.updatedAt) < Date.parse(value + 'T00:00:00'))) return false
        break
      case 'is':
        if (value === 'done' || value === 'open') {
          if (!task || !!task.item.checked !== (value === 'done')) return false
          break
        }
        if (!['favorite', 'starred', '收藏'].includes(value) || !page.favorite) return false
        break
      case 'lang':
        if (task || !page.blocks.some((b) => b.kind === 'code' && normalize(b.extra ?? '') === value)) return false
        break
      case 'type':
      case 'has': {
        const base = page.fileKind || (page.database ? 'database' : page.sheet ? 'sheet' : 'doc')
        if (
          !value.split(',').some((type) => {
            if (task) return key === 'type' && (type === 'task' || type === 'todo' || type === kinds.task)
            if (
              key === 'type' &&
              (type === base || type === kinds[base as keyof typeof kinds] || (type === 'document' && base === 'doc'))
            )
              return true
            if (type === 'attachment' || type === '附件') return page.blocks.some((b) => !!b.asset)
            if (type === 'image' || type === '图片')
              return (
                page.blocks.some((b) => b.kind === 'image') ||
                (!!page.fileKind && /\.(png|jpe?g|webp|gif|avif|heic)$/i.test(page.title))
              )
            if (type === 'code' || type === '代码块') return page.blocks.some((b) => b.kind === 'code')
            if (type === 'board' || type === '画板') return page.blocks.some((b) => !!b.board)
            return key === 'has' && page.blocks.some((b) => b.kind === type)
          })
        )
          return false
      }
    }
  }
  return true
}

export type Body = { text: string; normalized: string }
const cache = new Map<string, Body>()
let chars = 0
// 只读本地文件。按内容摘要复用索引，重命名不重建，内容变化自动失效。
export async function indexFile(id: string, asset: Asset, name: string) {
  const pdf = isMacDesktop && /\.pdf$/i.test(name)
  const limit = (pdf ? 16 : 2) * 1024 ** 2
  if (asset.size > limit || (!pdf && !asset.type.startsWith('text/') && !textFile.test(name))) return
  const key = (pdf ? 'pdf:' : 'text:') + id
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  const text = pdf
    ? await invoke<string>('search_pdf', { id, size: asset.size, parts: asset.parts ?? [id] })
    : new TextDecoder('utf-8', { fatal: true }).decode(await readFile(id, asset, limit))
  if (!text || text.includes('\0')) return
  const body = { text, normalized: normalize(text) }
  cache.set(key, body)
  chars += text.length
  while (chars > 8_000_000 || cache.size > 2000) {
    const first = cache.keys().next().value!
    chars -= cache.get(first)!.text.length
    cache.delete(first)
  }
  return body
}
