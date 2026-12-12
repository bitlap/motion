import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  disconnectStorage, loadStorageConnections, saveStorageConfig, storageError, storageSyncScope, storageSyncStore, storageTarget,
  type StorageConfig, type StorageConnections, type StorageProfile, type StorageProvider,
} from './objectStorage'
import { isNative } from '../data/storage'
import { syncSpaces, type SyncRepository, type SyncResult } from './sync-spaces'

function autoKey(config: StorageConfig) {
  return `motion-auto-sync:${storageTarget(config)}`
}

function readAutomatic(config: StorageConfig | null) {
  try { return !!config && (localStorage.getItem(autoKey(config)) ?? (config.provider === 'icloud' ? 'true' : 'false')) === 'true' }
  catch { return false }
}

export function useCloudSync(repository: SyncRepository, ready: boolean, localVersion: RefObject<number>) {
  const [connections, setConnections] = useState<StorageConnections>({ active: null, cos: null, s3: null, icloud: null, icloudStatus: { available: false, scope: null, message: '正在检查 iCloud…' } })
  const config = connections.active ? connections[connections.active] : null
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

  const installConnections = useCallback((next: StorageConnections, resetStatus = true) => {
    setConnections(next)
    setConfigError('')
    if (!resetStatus) return
    setAutomatic(readAutomatic(next.active ? next[next.active] : null))
    setError('')
    setResult(undefined)
    setLastSync(undefined)
    setSyncedVersion(undefined)
  }, [])

  useEffect(() => {
    if (!isNative) return
    let live = true
    void loadStorageConnections().then(next => { if (live && !configuring.current) installConnections(next) }, failure => {
      if (live) setConfigError(storageError(failure, '无法读取云同步配置'))
    })
    return () => { live = false }
  }, [installConnections])

  const run = useCallback(async (mode: 'manual' | 'automatic' | 'resolve' = 'manual') => {
    if (!config || running.current || configuring.current || localChange.current) return
    const startedAtVersion = localVersion.current
    setBusy(true)
    setError('')
    try {
      running.current = syncSpaces(storageSyncStore(config), repository, localStorage, storageSyncScope(config), {
        resolveConflicts: mode === 'resolve', restoreMissing: mode !== 'automatic',
      })
      const next = await running.current
      setResult(next)
      if (!next.errors.length && !next.conflicts.length) {
        setLastSync(Date.now())
        setSyncedVersion(startedAtVersion)
      }
    } catch (failure) {
      setError(storageError(failure, '云同步失败'))
    } finally {
      running.current = null
      setBusy(false)
    }
  }, [config, localVersion, repository])

  useEffect(() => {
    if (!ready || !config || !automatic) return
    const check = () => { if (navigator.onLine) void run('automatic') }
    const timer = window.setInterval(check, 45_000)
    const foreground = () => {
      if (document.visibilityState !== 'visible') return
      void loadStorageConnections().then(next => {
        const nextConfig = next.active ? next[next.active] : null
        if (nextConfig && storageTarget(nextConfig) === storageTarget(config)) check()
        else installConnections(next)
      }, failure => setConfigError(storageError(failure, '无法读取云同步配置')))
    }
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', foreground)
    check()
    return () => { window.clearInterval(timer); window.removeEventListener('online', check); document.removeEventListener('visibilitychange', foreground) }
  }, [automatic, config, ready, run, installConnections])

  return {
    config, connections, configError, automatic, busy, result, error, lastSync, run,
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
    async refreshConnections() {
      if (running.current || configuring.current) return
      configuring.current = true
      try {
        const next = await loadStorageConnections()
        const nextConfig = next.active ? next[next.active] : null
        installConnections(next, (config ? storageTarget(config) : '') !== (nextConfig ? storageTarget(nextConfig) : ''))
      }
      catch (failure) { setConfigError(storageError(failure, '无法读取云同步配置')); throw failure }
      finally { configuring.current = false }
    },
    async save(profile: StorageProfile) {
      if (running.current) throw new Error('正在同步，请稍后再修改配置')
      if (configuring.current) throw new Error('正在更新云同步配置，请稍后重试')
      configuring.current = true
      try { installConnections(await saveStorageConfig(profile)) }
      finally { configuring.current = false }
    },
    async disconnect(provider: StorageProvider) {
      if (running.current) throw new Error('正在同步，请稍后再断开连接')
      if (configuring.current) throw new Error('正在更新云同步配置，请稍后重试')
      configuring.current = true
      try { installConnections(await disconnectStorage(provider), connections.active === provider) }
      finally { configuring.current = false }
    },
  }
}

export type CloudSync = ReturnType<typeof useCloudSync>
