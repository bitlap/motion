import { translate } from '../i18n'
import { readSnapshot } from '../data/archive'
import { defaultSpaceId, defaultSpaceName, key, type ProjectSpace, type SpaceCatalog, type Workspace } from '../data/model'
import { hashAsset, readAsset, safeAssetId, writeAsset } from '../data/storage'

export type SyncStore = {
  listHeads: () => Promise<string[]>
  get: (key: string) => Promise<Uint8Array | undefined>
  put: (key: string, bytes: Uint8Array) => Promise<void>
  hasAsset: (key: string) => Promise<boolean>
}

type LocalSpace = { space: ProjectSpace; workspace: Workspace }
export type SyncRepository = {
  catalog: () => Promise<SpaceCatalog>
  load: (id: string) => Promise<Workspace>
  apply: (space: ProjectSpace, workspace: Workspace, expected?: LocalSpace) => Promise<void>
}

type Clock = Record<string, number>
type Head = { version: 1; space: ProjectSpace; document: string; clock: Clock; originDefault?: true }
type Ledger = { device: string; synced: Record<string, string>; heads: Record<string, Head> }
export type SyncResult = { uploaded: number; downloaded: number; conflicts: string[]; errors: string[] }

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes)
const validId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,64}$/.test(value)
const syncIdOf = (space: ProjectSpace) => space.syncId ?? space.id

function readHead(path: string, bytes: Uint8Array): Head {
  const [, identity, device] = path.match(/^([\w-]{1,64})\/devices\/([\w-]{1,64})\.json$/) ?? []
  const data = JSON.parse(decode(bytes)) as Head
  if (!data || data.version !== 1 || !identity || identity === defaultSpaceId || data.space?.id !== identity || !device ||
    typeof data.space.name !== 'string' || !data.space.name.trim() ||
    (data.space.icon !== undefined && !validId(data.space.icon)) ||
    (data.originDefault !== undefined && data.originDefault !== true) ||
    typeof data.document !== 'string' || !safeAssetId(data.document) || !data.clock || Array.isArray(data.clock) ||
    !Object.hasOwn(data.clock, device) || Object.entries(data.clock).some(([id, value]) =>
      !validId(id) || !Number.isSafeInteger(value) || value < 1 || value >= Number.MAX_SAFE_INTEGER)) {
    throw new Error('云同步版本记录格式无效')
  }
  return data
}

function asLocalSpace(head: Head, identity: string, previous?: ProjectSpace): ProjectSpace {
  const id = previous?.id ?? identity
  return { id, name: head.space.name, icon: head.space.icon, ...(id === identity ? {} : { syncId: identity }) }
}

function dominates(a: Clock, b: Clock) {
  let newer = false
  for (const [id, value] of Object.entries(b)) {
    const count = Object.hasOwn(a, id) ? a[id] : 0
    if (count < value) return false
    newer ||= count > value
  }
  return newer || Object.keys(a).some(id => !Object.hasOwn(b, id))
}

function advance(heads: Head[], device: string): Clock {
  const clock: Clock = Object.create(null)
  for (const head of heads) {
    for (const [id, count] of Object.entries(head.clock)) clock[id] = Math.max(count, clock[id] ?? 0)
  }
  clock[device] = (clock[device] ?? 0) + 1
  return clock
}

const stateOf = (head: Pick<Head, 'space' | 'document'>) => JSON.stringify([head.space.name, head.space.icon ?? null, head.document])

function readLedger(storage: Storage, storageKey: string): Ledger {
  const raw = storage.getItem(storageKey)
  try {
    if (!raw) return { device: key(), synced: Object.create(null), heads: Object.create(null) }
    const ledger = JSON.parse(raw) as Ledger
    if (ledger && validId(ledger.device) && ledger.synced && typeof ledger.synced === 'object' &&
      !Array.isArray(ledger.synced) && Object.entries(ledger.synced).every(([id, state]) => validId(id) && typeof state === 'string')) {
      const heads: Record<string, Head> = Object.create(null)
      for (const [path, head] of Object.entries(ledger.heads ?? {})) heads[path] = readHead(path, encode(head))
      return { device: ledger.device, synced: Object.assign(Object.create(null), ledger.synced), heads }
    }
  } catch { /* A new baseline will preserve both versions of any existing space. */ }
  return { device: key(), synced: Object.create(null), heads: Object.create(null) }
}

async function batches<T>(items: T[], action: (item: T) => Promise<void>) {
  for (let index = 0; index < items.length; index += 4) {
    const batch = await Promise.allSettled(items.slice(index, index + 4).map(action))
    const failure = batch.find(result => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
  }
}

export async function syncSpaces(remote: SyncStore, repo: SyncRepository, storage: Storage, target: string,
  { resolveConflicts = false, restoreMissing = false }: { resolveConflicts?: boolean; restoreMissing?: boolean } = {},
): Promise<SyncResult> {
  const storageKey = `motion-sync:${target}`
  const ledger = readLedger(storage, storageKey)
  const checkpoint = () => storage.setItem(storageKey, JSON.stringify(ledger))
  checkpoint()
  const result: SyncResult = { uploaded: 0, downloaded: 0, conflicts: [], errors: [] }
  const catalog = await repo.catalog()
  const localSpaces = new Map(catalog.spaces.map(space => [syncIdOf(space), space]))
  const removed = new Set(catalog.removedSpaceIds)
  const remoteSpaces = new Map<string, Head[]>()
  const missingHeads = new Map<string, Head>()
  const localAssets = new Set<string>()

  // Object listings may temporarily omit recently written objects. Re-read known heads directly.
  await batches([...new Set([...await remote.listHeads(), ...Object.keys(ledger.heads)])], async path => {
    if (removed.has(path.split('/', 1)[0])) return
    const previous = ledger.heads[path]
    const bytes = await remote.get(path)
    if (!bytes) {
      if (previous) missingHeads.set(path, previous)
      return
    }
    const received = readHead(path, bytes)
    const head = previous && dominates(previous.clock, received.clock) ? previous : received
    ledger.heads[path] = head
    const identity = head.space.id
    const list = remoteSpaces.get(identity) ?? []
    list.push(head)
    remoteSpaces.set(identity, list)
  })
  for (const [path, missing] of missingHeads) {
    if (remoteSpaces.get(missing.space.id)?.some(head => dominates(head.clock, missing.clock) || stateOf(head) === stateOf(missing))) {
      missingHeads.delete(path)
      delete ledger.heads[path]
    }
  }
  checkpoint()

  const defaultSpace = [...localSpaces.values()].find(space => space.id === defaultSpaceId)
  if (defaultSpace && !remoteSpaces.has(syncIdOf(defaultSpace))) {
    const workspace = await repo.load(defaultSpace.id).catch(() => undefined)
    const pristine = workspace?.starter && defaultSpace.name === defaultSpaceName && !defaultSpace.icon
    const adopt = pristine && [...remoteSpaces].filter(([id, heads]) => !localSpaces.has(id) &&
      heads.some(head => head.originDefault)).map(([id]) => id).sort()[0]
    if (adopt) {
      localSpaces.delete(syncIdOf(defaultSpace))
      localSpaces.set(adopt, defaultSpace)
    }
  }

  async function retrieve(head: Head) {
    const bytes = await remote.get(`${head.space.id}/workspaces/${head.document}`)
    if (!bytes) throw new Error('云端缺少此版本的文档快照')
    if (await hashAsset(bytes) !== head.document) throw new Error('云端页面数据校验失败')
    const workspace = readSnapshot(decode(bytes))
    await batches(Object.keys(workspace.assets), async id => {
      if (localAssets.has(id)) return
      const metadata = workspace.assets[id]
      const existing = await readAsset(id).catch(() => undefined)
      if (!existing || existing.byteLength !== metadata.size || await hashAsset(existing) !== id) {
        const bytes = await remote.get(`assets/${id}`) ?? await remote.get(`${head.space.id}/assets/${id}`)
        if (!bytes) throw new Error(translate('云端缺少附件「{0}」', metadata.name))
        if (bytes.byteLength !== metadata.size || await hashAsset(bytes) !== id) throw new Error('云端附件校验失败')
        await writeAsset(id, bytes)
      }
      localAssets.add(id)
    })
    return workspace
  }

  async function publish(space: ProjectSpace, identity: string, workspace: Workspace, bytes: Uint8Array, document: string, heads: Head[]) {
    await batches(Object.keys(workspace.assets), async id => {
      const path = `assets/${id}`
      if (!await remote.hasAsset(path)) {
        const image = await readAsset(id)
        if (await hashAsset(image) !== id) throw new Error('本机附件校验失败')
        await remote.put(path, image)
      }
    })
    await remote.put(`${identity}/workspaces/${document}`, bytes)
    const cloudSpace = { id: identity, name: space.name, icon: space.icon }
    const originDefault = space.id === defaultSpaceId || heads.some(head => head.originDefault)
    const record: Head = { version: 1, space: cloudSpace, document, clock: advance(heads, ledger.device), ...(originDefault ? { originDefault: true } : {}) }
    const path = `${identity}/devices/${ledger.device}.json`
    await remote.put(path, encode(record))
    for (const [missingPath, missing] of missingHeads) {
      if (missing.space.id === identity && dominates(record.clock, missing.clock)) {
        missingHeads.delete(missingPath)
        delete ledger.heads[missingPath]
      }
    }
    ledger.heads[path] = record
    ledger.synced[identity] = stateOf(record)
    checkpoint()
    result.uploaded++
  }

  async function preserve(head: Head) {
    const suffix = await hashAsset(encode([head.space.id, stateOf(head)]))
    const id = `conflict-${suffix.slice(0, 40)}`
    if (removed.has(id) || remoteSpaces.has(id)) return
    const space = localSpaces.get(id) ?? { id, icon: head.space.icon, name: `${head.space.name}（同步冲突）` }
    const workspace = localSpaces.has(id) ? await repo.load(id) : await retrieve(head)
    if (!localSpaces.has(id)) {
      await repo.apply(space, workspace)
      localSpaces.set(id, space)
      result.downloaded++
    }
    const bytes = encode(workspace)
    await publish(space, id, workspace, bytes, await hashAsset(bytes), [])
    remoteSpaces.set(id, [])
  }

  for (const id of new Set([...localSpaces.keys(), ...remoteSpaces.keys(), ...[...missingHeads.values()].map(head => head.space.id)])) {
    try {
      const space = localSpaces.get(id)
      const workspace = space ? await repo.load(space.id) : undefined
      const local = space && workspace ? { space, workspace } : undefined
      const pristine = local?.space.id === defaultSpaceId && local.workspace.starter && local.space.name === defaultSpaceName && !local.space.icon
      const bytes = workspace ? encode({ ...workspace, starter: undefined }) : undefined
      const document = bytes ? await hashAsset(bytes) : undefined
      const state = space && document ? stateOf({ space, document }) : undefined
      const base = ledger.synced[id]
      const heads = remoteSpaces.get(id) ?? []
      const maximal = heads.filter(head => !heads.some(other => dominates(other.clock, head.clock)))
      const versions = [...new Map(maximal.map(head => [stateOf(head), head])).values()]
      const current = versions.length === 1 ? versions[0] : undefined
      const currentState = current ? stateOf(current) : undefined
      const missing = [...missingHeads.values()].filter(head => head.space.id === id)
      const knownLocal = missing.filter(head => stateOf(head) === state || stateOf(head) === base)

      if (missing.length && (!versions.length || knownLocal.length)) {
        if (!local || pristine) throw new Error('云端同步记录已不存在，这台设备没有可恢复的本地版本')
        const competing = versions.filter(version => stateOf(version) !== state && !knownLocal.some(head => dominates(head.clock, version.clock)))
        if (competing.length && !resolveConflicts) {
          result.conflicts.push(local.space.name)
          continue
        }
        if (!restoreMissing) throw new Error('云端同步记录已不存在。点击「立即同步」可从本机重新上传')
        for (const version of competing) await preserve(version)
        await publish(local.space, id, local.workspace, bytes!, document!, [...heads, ...missing])
        continue
      }

      if (current && local && state === currentState && syncIdOf(local.space) === id) {
        ledger.synced[id] = state!
        checkpoint()
      } else if (current && (!local || pristine || state === base)) {
        await repo.apply(asLocalSpace(current, id, local?.space), await retrieve(current), local)
        ledger.synced[id] = currentState!
        checkpoint()
        result.downloaded++
      } else if (local && !pristine && (!versions.length || currentState === base && current)) {
        await publish(local.space, id, local.workspace, bytes!, document!, heads)
      } else if (versions.length) {
        if (!resolveConflicts) {
          result.conflicts.push(space?.name ?? versions[0].space.name)
          continue
        }
        if (local && !pristine) {
          for (const version of versions) if (stateOf(version) !== state) await preserve(version)
          await publish(local.space, id, local.workspace, bytes!, document!, heads)
        } else {
          const [chosen, ...others] = versions.sort((a, b) => stateOf(a).localeCompare(stateOf(b)))
          for (const version of others) await preserve(version)
          const workspace = await retrieve(chosen)
          const space = asLocalSpace(chosen, id, local?.space)
          await repo.apply(space, workspace, local)
          const bytes = encode(workspace)
          await publish(space, id, workspace, bytes, await hashAsset(bytes), heads)
          result.downloaded++
        }
      }
    } catch (error) {
      const message = typeof error === 'string' ? error : error instanceof Error ? error.message : '同步失败'
      const name = localSpaces.get(id)?.name ?? [...missingHeads.values()].find(head => head.space.id === id)?.space.name ?? id
      result.errors.push(`${name}: ${translate(message)}`)
    }
  }
  return result
}
