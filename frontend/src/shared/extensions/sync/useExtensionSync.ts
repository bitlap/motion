import { invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isMacDesktop } from '../../../platform/runtime'
import { extensionStore, storageTarget, type StorageConfig } from '../../sync/objectStorage'
import { readSharedCalendarSettings } from '../calendar-settings'
import type { ExtensionId } from '../preferences'
import { randomDevice, synchronize, unlock, type Cipher, type Local } from './protocol'

const plugins = ['calendar', 'clipboard'] as const
type Options = { enabled: boolean; calendar: boolean; clipboard: boolean }
type Report = { count?: number; size?: number; time?: number; error?: string }
type Reports = Partial<Record<ExtensionId, Report>>
const empty = { enabled: false, calendar: false, clipboard: false }

function options(key: string): Options {
  try {
    const o = JSON.parse(localStorage.getItem(key) || '{}')
    return { enabled: o.enabled === true, calendar: o.calendar === true, clipboard: o.clipboard === true }
  } catch {
    return empty
  }
}

async function snapshot(plugin: ExtensionId, key: string) {
  const expected = await invoke<Record<string, unknown> | null>('extension_settings', { plugin })
  const favorites = async (uid?: string) => new Uint8Array(await invoke<ArrayBuffer>('clipboard_favorites', { uid }))
  const data = plugin === 'clipboard' ? JSON.parse(new TextDecoder().decode(await favorites())) : null
  let device: string = data?.device ?? localStorage.getItem(key + ':device')
  if (!device) {
    device = randomDevice()
    localStorage.setItem(key + ':device', device)
  }
  const local: Local = {
    calendar: plugin === 'calendar' ? readSharedCalendarSettings(expected) : {},
    boards: plugin === 'clipboard' && Array.isArray(expected?.boards) ? expected.boards : [],
    favorites: data?.items ?? [],
    read: favorites,
    async apply(item, expected, body) {
      const meta = new TextEncoder().encode(JSON.stringify({ item, expected }) + '\n')
      const bytes = new Uint8Array(meta.length + body.length)
      bytes.set(meta)
      bytes.set(body, meta.length)
      await invoke('apply_favorite', bytes)
    },
    async save(calendar, boards) {
      await invoke('merge_extension_settings', { plugin, expected, patch: plugin === 'calendar' ? calendar : { boards } })
      window.dispatchEvent(new Event('motion-extension-settings'))
    },
  }
  return { device, local }
}

export function useExtensionSync(config: StorageConfig | null) {
  const key = isMacDesktop && config ? 'motion-extension-sync:v1:' + storageTarget(config) : ''
  const [revision, refresh] = useState(0)
  // 只缓存校验过的不可变清单。每轮重新获取设备指针，正文和图片不常驻内存。
  const manifests = useMemo(() => new Map<string, Uint8Array>(), [key])
  const session = useRef<{ key: string; cipher: Cipher } | undefined>(undefined)
  useEffect(() => {
    session.current = undefined
    report('')
  }, [key])
  const [active, setActive] = useState<ExtensionId>()
  const [notice, report] = useState('')
  const prefs = useMemo(() => (key ? options(key) : empty), [key, revision])
  const reports = useMemo<Reports>(() => {
    try {
      return key ? (JSON.parse(localStorage.getItem(key + ':stats') || '{}') ?? {}) : {}
    } catch {
      return {}
    }
  }, [key, revision])
  const locked = prefs.enabled && prefs.clipboard && session.current?.key !== key
  const failed = prefs.enabled && plugins.some((id) => prefs[id] && reports[id]?.error)
  const run = useCallback(
    async (signal: AbortSignal, only?: ExtensionId, password?: string) => {
      if (!key || !config) return
      const selected = options(key)
      if (!selected.enabled) return
      let cipher = session.current?.key === key ? session.current.cipher : undefined
      if (password && only === 'clipboard' && selected.clipboard) {
        try {
          cipher = await unlock(password)
        } catch {
          report('无法解锁剪贴板收藏')
          return
        }
      }
      for (const id of plugins) {
        if (signal.aborted || (only && only !== id) || !selected[id] || (id === 'clipboard' && !cipher)) continue
        setActive(id)
        let update: Report
        try {
          const { device, local } = await snapshot(id, key)
          update = await synchronize(
            id,
            device,
            extensionStore(config, id),
            local,
            signal,
            id === 'clipboard' ? cipher : undefined,
            manifests,
          )
          if (id === 'clipboard' && cipher) session.current = { key, cipher }
        } catch (e) {
          if (signal.aborted) return
          const error = e instanceof Error ? e.message : ''
          if (error === '同步口令错误或密文损坏') session.current = undefined
          update = { error: ['同步口令错误或密文损坏', '扩展同步数据异常'].includes(error) ? error : '扩展同步失败，请重试' }
        } finally {
          setActive(undefined)
        }
        try {
          const stats = JSON.parse(localStorage.getItem(key + ':stats') || '{}')
          stats[id] = update.error ? { ...stats[id], ...update } : update
          localStorage.setItem(key + ':stats', JSON.stringify(stats))
          report('')
          refresh((v) => v + 1)
        } catch {
          report('无法保存，请重试')
        }
      }
    },
    [key, config, manifests],
  )
  return {
    prefs,
    active,
    reports,
    locked,
    failed,
    notice,
    run,
    change(id: keyof Options, value: boolean) {
      if (!key) return
      try {
        if (!value) manifests.clear()
        localStorage.setItem(key, JSON.stringify({ ...options(key), [id]: value }))
        if (!value && id !== 'calendar') session.current = undefined
        report('')
        refresh((v) => v + 1)
      } catch {
        report('无法保存，请重试')
      }
    },
    lock() {
      session.current = undefined
      refresh((v) => v + 1)
    },
  }
}
