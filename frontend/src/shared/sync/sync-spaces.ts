import { translate } from '../i18n'
import { readSnapshot } from '../data/archive/archive'
import { defaultSpaceId, isDefaultSpaceName, key, type ProjectSpace, type SpaceCatalog, type Workspace } from '../data/model'
import { hashAsset, readAsset, safeAssetId, writeAsset } from '../data/storage'
import { mergeDocuments } from './merge-documents'

export type SyncStore = {
  listHeads: () => Promise<string[]>
  get: (key: string) => Promise<Uint8Array | undefined>
  put: (key: string, bytes: Uint8Array) => Promise<void>
  hasAsset: (key: string) => Promise<boolean>
}

type LocalSpace = { space: ProjectSpace; workspace: Workspace }
export type SyncRepository = {
  hasUnsavedChanges?: () => boolean
  catalog: () => Promise<SpaceCatalog>
  load: (id: string) => Promise<Workspace>
  apply: (space: ProjectSpace, workspace: Workspace, expected?: LocalSpace) => Promise<void>
}

type Clock = Record<string, number>
type Ancestor = { document: string; clock: Clock }
type Head = Ancestor & { version: 1; space: ProjectSpace; originDefault?: true; ancestors?: Ancestor[] }
type Ledger = { device: string; synced: Record<string, string>; heads: Record<string, Head> }
export type SyncResult = { uploaded: number; downloaded: number; conflicts: string[]; errors: string[] }

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes)
const validId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,64}$/.test(value)
const syncIdOf = (space: ProjectSpace) => space.syncId ?? space.id
const validClock = (value: unknown): value is Clock => !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length > 0 && Object.entries(value).every(([id, count]) =>
    validId(id) && Number.isSafeInteger(count) && count >= 1 && count < Number.MAX_SAFE_INTEGER)
const covers = (a: Clock, b: Clock) => Object.entries(b).every(([id, count]) => Object.hasOwn(a, id) && a[id] >= count)

function readHead(path: string, bytes: Uint8Array): Head {
  const [, identity, device] = path.match(/^([\w-]{1,64})\/devices\/([\w-]{1,64})\.json$/) ?? []
  const data = JSON.parse(decode(bytes)) as Head
  if (!data || data.version !== 1 || !identity || identity === defaultSpaceId || data.space?.id !== identity || !device ||
    typeof data.space.name !== 'string' || !data.space.name.trim() ||
    (data.space.icon !== undefined && !validId(data.space.icon)) ||
    (data.originDefault !== undefined && data.originDefault !== true) ||
    typeof data.document !== 'string' || !safeAssetId(data.document) || !validClock(data.clock) || !Object.hasOwn(data.clock, device) ||
    (data.ancestors !== undefined && (!Array.isArray(data.ancestors) || data.ancestors.length > 64 || data.ancestors.some(ancestor =>
      !ancestor || typeof ancestor.document !== 'string' || !safeAssetId(ancestor.document) || !validClock(ancestor.clock) || !covers(data.clock, ancestor.clock))))) {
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

function ancestry(heads: Head[]): Ancestor[] {
  const signature = (ancestor: Ancestor) => JSON.stringify([ancestor.document, Object.entries(ancestor.clock).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)])
  const versions = heads.flatMap(head => [{ document: head.document, clock: head.clock }, ...head.ancestors ?? []])
  // 有界保存最近祖先；旧基线被截断时退回保留两份，不冒险套用非共同基线。
  const age = (ancestor: Ancestor) => Object.values(ancestor.clock).reduce((total, count) => total + count, 0)
  return [...new Map(versions.map(ancestor => [signature(ancestor), ancestor])).values()]
    .sort((a, b) => age(b) - age(a) || (signature(a) < signature(b) ? -1 : signature(a) > signature(b) ? 1 : 0)).slice(0, 64)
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
  } catch { /* 使用新基线，让已有空间的两个版本都能保留。 */ }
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
  const previousHeads = Object.values(ledger.heads)
  const checkpoint = () => storage.setItem(storageKey, JSON.stringify(ledger))
  checkpoint()
  const result: SyncResult = { uploaded: 0, downloaded: 0, conflicts: [], errors: [] }
  const catalog = await repo.catalog()
  const localSpaces = new Map(catalog.spaces.map(space => [syncIdOf(space), space]))
  const removed = new Set(catalog.removedSpaceIds)
  const remoteSpaces = new Map<string, Head[]>()
  const missingHeads = new Map<string, Head>()
  const localAssets = new Set<string>()

  // 对象列表可能暂时遗漏刚写入的记录，因此直接重读已知设备的版本记录。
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
    const pristine = workspace?.starter && isDefaultSpaceName(defaultSpace.name) && !defaultSpace.icon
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
    const record: Head = { version: 1, space: cloudSpace, document, clock: advance(heads, ledger.device), ancestors: ancestry(heads), ...(originDefault ? { originDefault: true } : {}) }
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

  async function mergeVersions(identity: string, local: LocalSpace | undefined, versions: Head[], heads: Head[], pristine = false) {
    // 基线只参与比较，不下载其中已被后续版本移除的附件。
    let baseline: Workspace | undefined
    let previousDetails: string | undefined
    const previous = ledger.synced[identity]
    if (previous) {
      let recorded: unknown
      try { recorded = JSON.parse(previous) } catch { /* 损坏的本机基线按首次同步处理，不丢弃任何文档。 */ }
      const [name, icon] = Array.isArray(recorded) ? recorded : []
      if (typeof name === 'string') previousDetails = JSON.stringify([name, icon ?? null])
    }
    const known = [...previousHeads, ...heads].filter(head => head.space.id === identity)
    const localBases = previousHeads.filter(head => head.space.id === identity && stateOf(head) === previous)
    // 本机未上传编辑继承最后已知版本；远端分叉必须共同覆盖候选祖先的时钟。
    // 不能直接拿最后上传的本机文档作基线，它可能正是并发分叉中的一端。
    const clocks = [...versions.map(head => head.clock), ...(local && !pristine ? localBases.map(head => head.clock) : [])]
    if (!local || pristine || localBases.length) for (const candidate of ancestry(known)) {
      if (!clocks.every(clock => covers(clock, candidate.clock))) continue
      const bytes = await remote.get(`${identity}/workspaces/${candidate.document}`)
      if (!bytes) continue
      if (await hashAsset(bytes) !== candidate.document) throw new Error('云端页面数据校验失败')
      baseline = readSnapshot(decode(bytes))
      break
    }
    const ordered = [...versions].sort((a, b) => stateOf(a) < stateOf(b) ? -1 : stateOf(a) > stateOf(b) ? 1 : 0)
    const branches = local && !pristine ? [local.workspace] : []
    for (const version of ordered) branches.push(await retrieve(version))
    const merged = mergeDocuments(branches, baseline)
    const destination = asLocalSpace(ordered[0], identity, local?.space)
    const candidates = [...(local && !pristine ? [local.space] : []), ...ordered.map(head => head.space)]
    const details = (space: ProjectSpace) => JSON.stringify([space.name, space.icon ?? null])
    const changed = candidates.filter(space => details(space) !== previousDetails)
    // 空间名称、图标也要确定性收敛，但不为元数据冲突复制任何文档或空间。
    const chosen = (changed.length ? changed : candidates).sort((a, b) => details(a) < details(b) ? -1 : details(a) > details(b) ? 1 : 0)[0]
    const space = { ...destination, name: chosen.name, icon: chosen.icon }
    if (merged.conflicts && !resolveConflicts) {
      result.conflicts.push(space.name)
      return
    }
    // 先原子安装合并结果，再提交覆盖所有已知版本的时钟；失败时本地仍保有两份文档。
    await repo.apply(space, merged.workspace, local)
    result.downloaded++
    const bytes = encode(merged.workspace)
    await publish(space, identity, merged.workspace, bytes, await hashAsset(bytes), heads)
  }

  for (const id of new Set([...localSpaces.keys(), ...remoteSpaces.keys(), ...[...missingHeads.values()].map(head => head.space.id)])) {
    try {
      const space = localSpaces.get(id)
      const workspace = space ? await repo.load(space.id) : undefined
      const local = space && workspace ? { space, workspace } : undefined
      const pristine = local?.space.id === defaultSpaceId && local.workspace.starter && isDefaultSpaceName(local.space.name) && !local.space.icon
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
        if (!restoreMissing) throw new Error('云端同步记录已不存在。点击「立即同步」可从本机重新上传')
        if (competing.length) await mergeVersions(id, local, competing, [...heads, ...missing])
        else await publish(local.space, id, local.workspace, bytes!, document!, [...heads, ...missing])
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
        await mergeVersions(id, local, versions, heads, pristine)
      }
    } catch (error) {
      const message = typeof error === 'string' ? error : error instanceof Error ? error.message : '同步失败'
      const name = localSpaces.get(id)?.name ?? [...missingHeads.values()].find(head => head.space.id === id)?.space.name ?? id
      result.errors.push(`${name}: ${translate(message)}`)
    }
  }
  return result
}
