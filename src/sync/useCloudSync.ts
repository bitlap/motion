import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { cosError, cosSyncScope, cosSyncStore, cosTarget, disconnectCos, loadCosConfig, saveCosConfig, type CosConfig, type CosProfile } from './cos'
import { isDesktop } from '../data/storage'
import { syncSpaces, type SyncRepository, type SyncResult } from './sync-spaces'

function autoKey(config: CosConfig) {
  return `motion-auto-sync:${cosTarget(config)}`
}

function readAutomatic(config: CosConfig | null) {
  try { return !!config && localStorage.getItem(autoKey(config)) === 'true' }
  catch { return false }
}

export function useCloudSync(repository: SyncRepository, ready: boolean, localVersion: RefObject<number>) {
  const [config, setConfig] = useState<CosConfig | null>(null)
  const [configError, setConfigError] = useState('')
  const [automatic, setAutomatic] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SyncResult>()
  const [lastSync, setLastSync] = useState<number>()
  const [syncedVersion, setSyncedVersion] = useState<number>()
  const [error, setError] = useState('')
  const running = useRef<Promise<SyncResult> | null>(null)
  const localChange = useRef(false)
  const configuring = useRef(false)

  const installConfig = useCallback((next: CosConfig | null) => {
    setConfig(next)
    setAutomatic(readAutomatic(next))
    setConfigError('')
    setError('')
    setResult(undefined)
    setLastSync(undefined)
    setSyncedVersion(undefined)
  }, [])

  useEffect(() => {
    if (!isDesktop) return
    let live = true
    void loadCosConfig().then(next => { if (live && !configuring.current) installConfig(next) }, failure => {
      if (live) setConfigError(cosError(failure, '无法读取 COS 配置'))
    })
    return () => { live = false }
  }, [installConfig])

  const run = useCallback(async (mode: 'manual' | 'automatic' | 'resolve' = 'manual') => {
    if (!config || running.current || configuring.current || localChange.current) return
    const startedAtVersion = localVersion.current
    setBusy(true)
    setError('')
    try {
      running.current = syncSpaces(cosSyncStore(config), repository, localStorage, cosSyncScope(config), {
        resolveConflicts: mode === 'resolve', restoreMissing: mode !== 'automatic',
      })
      const next = await running.current
      setResult(next)
      if (!next.errors.length && !next.conflicts.length) {
        setLastSync(Date.now())
        setSyncedVersion(startedAtVersion)
      }
    } catch (failure) {
      setError(cosError(failure, 'COS 同步失败'))
    } finally {
      running.current = null
      setBusy(false)
    }
  }, [config, localVersion, repository])

  useEffect(() => {
    if (!ready || !config || !automatic) return
    const check = () => { if (navigator.onLine) void run('automatic') }
    const timer = window.setInterval(check, 45_000)
    window.addEventListener('online', check)
    check()
    return () => { window.clearInterval(timer); window.removeEventListener('online', check) }
  }, [automatic, config, ready, run])

  return {
    config, configError, automatic, busy, result, error, lastSync, run,
    pending: syncedVersion !== localVersion.current,
    async changeLocalSpaces(action: () => Promise<void>) {
      if (localChange.current) throw new Error('正在移动页面，请稍后再试')
      localChange.current = true
      try {
        await running.current?.catch(() => undefined)
        await action()
      } finally { localChange.current = false }
    },
    setAutomatic(value: boolean) {
      if (!config) return
      try {
        localStorage.setItem(autoKey(config), String(value))
        setAutomatic(value)
        setError('')
      } catch { setError('无法保存自动同步设置') }
    },
    async save(profile: CosProfile) {
      if (running.current) throw new Error('正在同步，请稍后再修改配置')
      configuring.current = true
      try { installConfig(await saveCosConfig(profile)) }
      finally { configuring.current = false }
    },
    async disconnect() {
      if (running.current) throw new Error('正在同步，请稍后再断开连接')
      configuring.current = true
      try { await disconnectCos(); installConfig(null) }
      finally { configuring.current = false }
    },
  }
}

export type CloudSync = ReturnType<typeof useCloudSync>
