import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  disconnectStorage, loadStorageConnections, saveStorageConfig, storageError, storageSyncScope, storageSyncStore, storageTarget,
  type StorageConfig, type StorageConnections, type StorageProfile, type StorageProvider,
} from './objectStorage'
import { useExtensionSync } from '../extensions/sync/useExtensionSync'
import { isNative } from '../data/storage'
import { activityTracker, readActivity, type Activity } from './activity'
import type { Decisions } from './merge-documents'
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
  const extensions = useExtensionSync(config)
  const syncExtensions = extensions.run
  const [configError, setConfigError] = useState('')
  const [automatic, setAutomatic] = useState(false)
  const [transfer, setTransfer] = useState<{ name: string; completed: number; total: number }>()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SyncResult>()
  const [lastSync, setLastSync] = useState<number>()
  const [syncedVersion, setSyncedVersion] = useState<number>()
  const [error, setError] = useState('')
  const [activity, update] = useState<Activity>({history:[],conflicts:[],baseline:{}})
  const [paused, setPaused] = useState(false)
  const controller = useRef<AbortController>(undefined)
  const running = useRef<Promise<SyncResult | void> | null>(null)
  const localChange = useRef(false)
  const configuring = useRef(false)
  const [changingTarget, setChangingTarget] = useState(false)
  const [targetChange, setTargetChange] = useState<{ from: StorageConfig; to: StorageConfig | null; unsynced: boolean }>()
  const confirmation = useRef<((accepted: boolean) => void) | undefined>(undefined)

  const answerTargetChange = useCallback((accepted: boolean) => {
    const answer = confirmation.current
    confirmation.current = undefined
    setTargetChange(undefined)
    answer?.(accepted)
  }, [])
  const cancelTargetChange = useCallback(() => answerTargetChange(false), [answerTargetChange])

  function requireSavedLocalData() {
    if (localChange.current) throw new Error('正在移动页面，请稍后再修改同步配置')
    if (repository.hasUnsavedChanges?.()) throw new Error('本机资料尚未保存成功，请等待保存完成或重试保存后再修改同步配置')
  }

  async function approveTargetChange(next: StorageConfig | null) {
    requireSavedLocalData()
    if (!config || next && storageTarget(config) === storageTarget(next)) return
    // 这里只请求确认，确认前不改配置、不访问新目标，也不清除旧目标的同步基线。
    const accepted = await new Promise<boolean>(resolve => {
      confirmation.current = resolve
      setTargetChange({ from: config, to: next, unsynced: syncedVersion !== localVersion.current })
    })
    if (!accepted) throw new DOMException('操作已取消', 'AbortError')
    // 等待确认期间也可能产生本机修改，不能只检查一次。
    requireSavedLocalData()
  }

  const installConnections = useCallback((next: StorageConnections, resetStatus = true) => {
    setConnections(next)
    setConfigError('')
    if (!resetStatus) return
    const current = next.active ? next[next.active] : null
    update(current ? readActivity(storageSyncScope(current)) : {history:[],conflicts:[],baseline:{}})
    setPaused(false)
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

  const run = useCallback(async (mode: 'manual' | 'automatic' | 'resolve' | 'calendar' | 'clipboard' = 'manual', password?: string, decisions?: Decisions) => {
    if (!config || running.current || configuring.current || localChange.current) return
    if (paused) return
    const scope = storageSyncScope(config)
    const extensionOnly = mode === 'calendar' || mode === 'clipboard'
    const tracker = extensionOnly ? undefined : activityTracker(scope, update)
    const control = new AbortController()
    controller.current = control
    const startedAtVersion = localVersion.current
    setBusy(true)
    try {
      if (extensionOnly) {
        running.current = syncExtensions(control.signal, mode, password)
        await running.current
        return
      }
      setError('')
      running.current = syncSpaces(storageSyncStore(config), repository, localStorage, storageSyncScope(config), {
        signal: control.signal, observe: event => {
          if (event.kind === 'check' || event.kind === 'saved') setTransfer(undefined)
          tracker?.observe(event)
        },
        progress: (name, completed, total) => setTransfer({ name, completed, total }),
        resolveConflicts: mode === 'resolve', decisions, restoreMissing: mode !== 'automatic',
      }).then(async result => {
        setTransfer(undefined)
        await syncExtensions(control.signal)
        return result
      })
      const next = await running.current
      if (!next) return
      tracker?.finish(control.signal.aborted?'paused':undefined)
      setResult(next)
      if (!next.errors.length && !next.conflicts.length) {
        setLastSync(Date.now())
        setSyncedVersion(startedAtVersion)
      }
    } catch (failure) {
      tracker?.finish(control.signal.aborted?'paused':'failed')
      if (!control.signal.aborted) setError(storageError(failure, '云同步失败'))
    } finally {
      controller.current = undefined
      running.current = null
      setTransfer(undefined)
      setBusy(false)
    }
  }, [config, localVersion, repository, paused, syncExtensions])

  useEffect(() => {
    if (!ready || !config || !automatic || paused) return
    const check = () => { if (navigator.onLine) void run('automatic') }
    const timer = window.setInterval(check, 45_000)
    const foreground = () => {
      if (document.visibilityState !== 'visible') return
      void loadStorageConnections().then(next => {
        if (configuring.current) return
        const nextConfig = next.active ? next[next.active] : null
        if (nextConfig && storageTarget(nextConfig) === storageTarget(config)) check()
        else installConnections(next)
      }, failure => setConfigError(storageError(failure, '无法读取云同步配置')))
    }
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', foreground)
    check()
    return () => { window.clearInterval(timer); window.removeEventListener('online', check); document.removeEventListener('visibilitychange', foreground) }
  }, [automatic, config, ready, run, installConnections, paused])

  const resumeRequested = useRef(false)
  useEffect(()=>{
    if (!paused && !busy && resumeRequested.current) {
      resumeRequested.current=false
      void run('automatic')
    }
  },[paused,busy,run])

  return {
    config, connections, configError, automatic, busy, transfer, result, error, lastSync, run,
    activity, paused, extensions,
    pause() { controller.current?.abort(); setPaused(true) },
    resume() { resumeRequested.current=true; setPaused(false) },
    changingTarget, targetChange, cancelTargetChange, confirmTargetChange: () => answerTargetChange(true),
    pending: syncedVersion !== localVersion.current,
    async changeLocalSpaces(action: () => Promise<void>) {
      if (configuring.current) throw new Error('正在更新云同步配置，请稍后重试')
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
      setChangingTarget(true)
      try {
        await approveTargetChange(profile)
        installConnections(await saveStorageConfig(profile))
      }
      finally { configuring.current = false; setChangingTarget(false) }
    },
    async disconnect(provider: StorageProvider) {
      if (running.current) throw new Error('正在同步，请稍后再断开连接')
      if (configuring.current) throw new Error('正在更新云同步配置，请稍后重试')
      configuring.current = true
      setChangingTarget(true)
      try {
        if (connections.active === provider) await approveTargetChange(null)
        installConnections(await disconnectStorage(provider), connections.active === provider)
      }
      finally { configuring.current = false; setChangingTarget(false) }
    },
  }
}

export type CloudSync = ReturnType<typeof useCloudSync>
