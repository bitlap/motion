import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { Clip, Result } from './history'

const step = () => Math.max(204, Math.min(275, Math.round(innerHeight * 0.67))) + 16

// 虚拟轨道只在可视范围前后各多画三张。快照由本次查询独占，过期请求不能写入下一次搜索。
export function useTrack(result: Result | undefined, failed: () => void) {
  const row = useRef<HTMLDivElement>(null)
  const pages = useRef(new Map<number, Promise<Result>>())
  const [loaded, render] = useState<Map<number, Result>>(new Map())
  const [area, resize] = useState({ left: 0, width: innerWidth, step: step() })
  const count = result?.matched ?? 0
  const size = result?.limit || 48
  const first = Math.max(0, Math.floor(area.left / area.step) - 3)
  const end = Math.min(count, Math.ceil((area.left + area.width) / area.step) + 3)
  const startPage = Math.floor(first / size)
  const lastPage = Math.floor(Math.max(0, end - 1) / size)
  useLayoutEffect(() => {
    pages.current = new Map()
    render(new Map())
  }, [result])
  useEffect(() => {
    const onResize = () => resize({ left: row.current?.scrollLeft ?? 0, width: innerWidth, step: step() })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  function load(page: number) {
    if (!result || !page) return Promise.resolve(result!)
    const cache = pages.current
    if (!cache.has(page)) {
      cache.set(
        page,
        invoke<Result>('clipboard_history', { filter: { snapshot: result.snapshot, thumbnails: true, page } }).catch(
          (error) => {
            cache.delete(page)
            throw error
          },
        ),
      )
    }
    return cache.get(page)!
  }
  useEffect(() => {
    if (!count || !result) return
    let active = true
    const from = Math.max(0, startPage - 1)
    const to = Math.min(Math.ceil(count / size) - 1, lastPage + 1)
    for (const key of pages.current.keys()) if (key < from || key > to) pages.current.delete(key)
    for (let i = from; i <= to; i++) {
      if (!i) continue
      void load(i)
        .then((page) => {
          if (!active) return
          render((prev) => {
            const next = new Map(prev)
            for (const key of next.keys()) if (key < from || key > to) next.delete(key)
            next.set(i, page)
            return next
          })
        })
        .catch(() => {
          if (active) failed()
        })
    }
    return () => {
      active = false
    }
  }, [result, startPage, lastPage])
  const at = (i: number) => {
    const page = i < size ? result : loaded.get(Math.floor(i / size))
    const clip = page?.items[i % size]
    return clip && page ? { clip, icons: page.icons, index: i } : undefined
  }
  const positions = Array.from({ length: Math.max(0, end - first) }, (_, i) => first + i)
  async function range(a: number, b: number) {
    const lo = Math.min(a, b),
      hi = Math.max(a, b)
    if (!result || hi - lo >= 1000) throw Error()
    const clips: Clip[] = []
    for (let page = Math.floor(lo / size); page <= Math.floor(hi / size); page++) {
      // 跨页框选仅取摘要，避免把成百上千张图片保留在选择状态中。
      const data = !page
        ? result
        : (loaded.get(page) ??
          (await invoke<Result>('clipboard_history', { filter: { snapshot: result.snapshot, page } })))
      for (let i = Math.max(lo, page * size); i <= Math.min(hi, (page + 1) * size - 1); i++) {
        const clip = data.items[i % size]
        if (!clip) throw Error()
        clips.push({ ...clip, thumb: null })
      }
    }
    return a > b ? clips.reverse() : clips
  }
  function reveal(i: number) {
    const node = row.current
    const x = area.step * i
    if (!node) {
      // 大图预览期间轨道卸载，翻页仍要跟随光标预读相邻记录。
      resize(old => ({ ...old, left:x }))
      return
    }
    if (x < node.scrollLeft) node.scrollLeft = x
    else if (x + area.step + 24 > node.scrollLeft + node.clientWidth)
      node.scrollLeft = x + area.step + 24 - node.clientWidth
  }
  return {
    at,
    positions,
    range,
    row,
    reveal,
    step: area.step,
    left: area.left,
    scroll: (node: HTMLDivElement) => resize({ left: node.scrollLeft, width: node.clientWidth, step: step() }),
  }
}
