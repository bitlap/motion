import type { Page, Workspace } from '../data/model'
import type { SyncEvent } from './sync-spaces'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { decisionKey } from './merge-documents'
import { canonical } from './deletions'

type Log = {
  time: number
  name: string
  action: 'upload' | 'download' | 'same' | 'delete' | 'conflict' | 'failed' | 'paused'
  changes: number
}
export type Comparison = {
  decision?: string
  differences?: { position:number; left?:string; right?:string }[]
  total?: number
  id: string
  name: string
  identity: string
  local: boolean
  choices: ({ title: string; text: string; date: string; deleted?: boolean } | null)[]
}
type Baseline = { time: number; stamps: Record<string, string> }
export type Activity = {
  baseline: Record<string, Baseline>
  history: Log[]
  conflicts: Comparison[]
  stage?: string
  position?: number
  total?: number
  name?: string
  assets?: number
  completed?: number
}

function compareBlocks(pages: (Page | undefined)[]) {
  if (pages.length !== 2 || !pages[0] || !pages[1]) return {}
  const [left, right] = pages.map(p => p!.blocks)
  const other = new Map(right.map((block, i) => [block.id, { block, i }]))
  const differences: NonNullable<Comparison['differences']> = []
  function describe(block: Page['blocks'][number], peer?: Page['blocks'][number]) {
    const text = block.text || block.extra || block.kind
    if (text === peer?.text && canonical(block) !== canonical(peer)) return block.kind + ' · ' + text.slice(0, 320)
    let at = 0
    if (peer) while (at < text.length && text[at] === peer.text[at]) at++
    const start = Math.max(0, at - 90)
    return (start ? '…' : '') + text.slice(start, start + 360) + (text.length > start + 360 ? '…' : '')
  }
  let total = 0
  left.forEach((block, i) => {
    const match = other.get(block.id)
    other.delete(block.id)
    if (match && match.i === i && canonical(block) === canonical(match.block)) return
    if (++total <= 20) differences.push({ position:i + 1, left:describe(block,match?.block), right:match && describe(match.block,block) })
  })
  for (const {block,i} of other.values()) if (++total <= 20) differences.push({position:i+1, right:describe(block)})
  return { differences, total }
}

const stamps = new WeakMap<Page, string>()
function stamp(page: Page) {
  let value = stamps.get(page)
  if (!value) {
    value = bytesToHex(sha256(new TextEncoder().encode(canonical(page))).slice(0, 12))
    stamps.set(page, value)
  }
  return value
}

export function changes(workspace: Workspace, baseline?: Baseline) {
  const pages = new Set(workspace.pages.map((p) => p.id))
  return {
    pending: workspace.pages.filter((p) => stamp(p) !== baseline?.stamps[p.id]),
    removed: Object.keys(baseline?.stamps ?? {}).filter((id) => !pages.has(id)),
  }
}

export function readActivity(scope: string): Activity {
  try {
    const value = JSON.parse(localStorage.getItem('motion-sync-ui:' + scope) || 'null')
    if (value?.baseline && Array.isArray(value.history))
      return {
        baseline: value.baseline,
        history: value.history.filter((row: Log) => row?.time > Date.now() - 30 * 86400000),
        conflicts: [],
      }
  } catch {
    /* 独立的本机展示缓存，损坏或丢失时等待下次核对。 */
  }
  return { baseline: {}, history: [], conflicts: [] }
}

export function activityTracker(scope: string, render: (next: Activity) => void) {
  let current: Activity = { ...readActivity(scope), stage: '正在核对版本' }
  const log = (item: Log) => {
    const history = [item, ...current.history].filter((row) => row.time > Date.now() - 30 * 86400000).slice(0, 100)
    current = { ...current, history }
    try {
      const data = JSON.stringify({ history, baseline: current.baseline })
      localStorage.setItem(
        'motion-sync-ui:' + scope,
        data.length < 300000 ? data : JSON.stringify({ history, baseline: {} }),
      )
    } catch {
      /* 即使空间不足也不能改变协议账本。 */
    }
  }
  render(current)
  return {
    observe(event: SyncEvent) {
      const name = event.name,
        time = Date.now()
      switch (event.kind) {
        case 'check':
          current = {
            ...current,
            stage: '正在核对版本',
            position: event.position,
            total: event.total,
            name,
            assets: undefined,
          }
          break
        case 'download':
        case 'upload':
          current = {
            ...current,
            stage: event.kind === 'upload' ? '正在上传' : '正在下载',
            name,
            assets: event.total,
            completed: event.completed,
          }
          break
        case 'failed':
          log({ time, name, action: 'failed', changes: 0 })
          break
        case 'conflict': {
          // 只在内存中保留有限预览，历史记录不写正文、文件内容或凭据。
          const indexes = event.branches.map((w) => new Map(w.pages.map((p) => [p.id, p])))
          const rows = event.ids.slice(0, 100).map((id) => ({
            id,
            name,
            identity: event.identity,
            decision: event.local ? decisionKey(event.identity, indexes.map(index => index.get(id))) : undefined,
            ...compareBlocks(indexes.map(index => index.get(id))),
            local: event.local,
            choices: indexes.map((index) => {
              const page = index.get(id)
              if (!page) return null
              const text = page.blocks
                .slice(0, 8)
                .map((b) => b.text.slice(0, 280))
                .join(' ')
                .slice(0, 280)
              return { title: page.title, text, date: page.updatedAt, deleted: page.deleted }
            }),
          }))
          current = { ...current, conflicts: [...current.conflicts, ...rows] }
          log({ time, name, action: 'conflict', changes: event.ids.length })
          break
        }
        case 'saved': {
          const previous = current.baseline[event.identity]
          const { pending, removed } = changes(event.workspace, previous)
          if (!pending.length && !removed.length && previous && event.direction === 'same') return
          const baseline = {
            ...current.baseline,
            [event.identity]: { time, stamps: Object.fromEntries(event.workspace.pages.map((p) => [p.id, stamp(p)])) },
          }
          if (event.direction === 'delete') delete baseline[event.identity]
          current = { ...current, baseline }
          log({ time, name, action: event.direction, changes: pending.length + removed.length })
        }
      }
      render(current)
    },
    finish(status?: 'paused' | 'failed') {
      if (status) log({ time: Date.now(), name: current.name ?? '', action: status, changes: 0 })
      render({ ...current, stage: undefined })
    },
  }
}
