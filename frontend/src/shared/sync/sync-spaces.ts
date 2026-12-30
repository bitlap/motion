import { downloadMode, downloadParts, pendingFile, uploadParts, type TransferProgress } from './file-transfer'
import { recoverDeletedSpace, changedAfterDeletion } from './recover-deleted-space'
import { canonical, mergeDeletionPages, validDeletionPages } from './deletions'
import { translate } from '../i18n'
import { readSnapshot } from '../data/archive/archive'
import { createEmptyWorkspace, defaultSpaceId, isDefaultSpaceName, key, type ProjectSpace, type SpaceCatalog, type SpaceDeletion, type Workspace } from '../data/model'
import { hashAsset, readAsset, safeAssetId, writeAsset } from '../data/storage'
import { mergeDocuments, type Decisions } from './merge-documents'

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
  remove?: (space: ProjectSpace, workspace: Workspace, deletion: SpaceDeletion, replacement?: Workspace) => Promise<void>
  rememberDeletion?: (identity: string, deletion: SpaceDeletion) => Promise<void>
  apply: (space: ProjectSpace, workspace: Workspace, expected?: LocalSpace) => Promise<void>
}

type Clock = Record<string, number>
type Ancestor = { document: string; clock: Clock }
type Head = Ancestor & { version: 1 | 2 | 3; deleted?: SpaceDeletion; space: ProjectSpace; originDefault?: true; ancestors?: Ancestor[] }
type Ledger = { device: string; synced: Record<string, string>; heads: Record<string, Head> }
export type SyncResult = { uploaded: number; downloaded: number; conflicts: string[]; errors: string[]; recovered?: string[] }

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
  if (!data || (data.version !== 1 && data.version !== 2 && data.version !== 3) || !identity || identity === defaultSpaceId || data.space?.id !== identity || !device ||
    (data.deleted !== undefined && (data.version === 1 || data.originDefault || data.deleted.space?.id !== identity ||
      typeof data.deleted.space.name !== 'string' || !data.deleted.space.name.trim() ||
      (data.deleted.space.icon !== undefined && !validId(data.deleted.space.icon)) || !validDeletionPages(data.deleted.pages))) ||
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

export type SyncEvent =
  | {kind:'check'; identity:string; name:string; position:number; total:number}
  | {kind:'upload'|'download'; name:string; total:number; completed:number}
  | {kind:'saved'; identity:string; name:string; workspace:Workspace; direction:'upload'|'download'|'same'|'delete'}
  | {kind:'conflict'; identity:string; name:string; ids:string[]; branches:Workspace[]; local:boolean}
  | {kind:'failed'; identity:string; name:string}

export async function syncSpaces(store: SyncStore, repo: SyncRepository, storage: Storage, target: string,
  { resolveConflicts = false, decisions, restoreMissing = false, progress, signal, observe }: {
    signal?:AbortSignal; observe?:(event:SyncEvent)=>void; decisions?: Decisions; resolveConflicts?: boolean; restoreMissing?: boolean; progress?: TransferProgress } = {},
): Promise<SyncResult> {
  // 允许当前请求落盘并完成检查点，暂停只阻止后续请求。观察器不参与提交和冲突裁决。
  function guard() { if (signal?.aborted) throw new Error('同步已暂停') }
  function emit(event:SyncEvent) { try { observe?.(event) } catch { /* 管理面板不可用不阻断同步。 */ } }
  const remote:SyncStore = {
    listHeads:async()=>{guard();return store.listHeads()},
    get:async path=>{guard();return store.get(path)},
    hasAsset:async path=>{guard();return store.hasAsset(path)},
    put:async (path,data)=>{guard();return store.put(path,data)},
  }
  guard()
  const storageKey = `motion-sync:${target}`
  const ledger = readLedger(storage, storageKey)
  const previousHeads = Object.values(ledger.heads)
  const checkpoint = () => storage.setItem(storageKey, JSON.stringify(ledger))
  checkpoint()
  const result: SyncResult = { uploaded: 0, downloaded: 0, conflicts: [], errors: [] }
  const catalog = await repo.catalog()
  const localSpaces = new Map(catalog.spaces.map(space => [syncIdOf(space), space]))
  const removed = new Set(catalog.removedSpaceIds)
  const deletions = new Map(Object.entries(catalog.spaceDeletions ?? {}))
  const remoteSpaces = new Map<string, Head[]>()
  const missingHeads = new Map<string, Head>()
  const localAssets = new Set<string>()
  const deferred = storage.getItem(downloadMode(target)) === 'on-demand'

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
      heads.some(head => head.originDefault) && !heads.some(head => head.deleted) && !deletions.has(id)).map(([id]) => id).sort()[0]
    if (adopt) {
      localSpaces.delete(syncIdOf(defaultSpace))
      localSpaces.set(adopt, defaultSpace)
    }
  }

  async function assets(kind:'upload'|'download',name:string,workspace:Workspace,action:(id:string)=>Promise<void>) {
    const ids = Object.keys(workspace.assets)
    let completed = 0, previous = Date.now()
    emit({kind,name,total:ids.length,completed})
    await batches(ids,async id=>{
      guard()
      await action(id)
      completed++
      if (completed===ids.length || Date.now()-previous>120) {
        previous=Date.now()
        emit({kind,name,total:ids.length,completed})
      }
    })
  }

  async function retrieve(head: Head) {
    const bytes = await remote.get(`${head.space.id}/workspaces/${head.document}`)
    if (!bytes) throw new Error('云端缺少此版本的文档快照')
    if (await hashAsset(bytes) !== head.document) throw new Error('云端页面数据校验失败')
    const workspace = readSnapshot(decode(bytes))
    await assets('download', head.space.name, workspace, async id => {
      const metadata = workspace.assets[id]
      if (metadata.parts) {
        if (deferred && metadata.size > 20 * 1024 ** 2) {
          storage.setItem(pendingFile(target, id), '1')
        } else await downloadParts(remote, storage, target, id, metadata, progress)
        return
      }
      if (localAssets.has(id)) return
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

  async function publish(space: ProjectSpace, identity: string, workspace: Workspace, bytes: Uint8Array, document: string, heads: Head[], deleted?: SpaceDeletion) {
    await assets('upload', space.name, workspace, async id => {
      const asset = workspace.assets[id]
      if (asset.parts) {
        await uploadParts(remote, asset, progress)
        return
      }
      const path = `assets/${id}`
      if (!await remote.hasAsset(path)) {
        const image = await readAsset(id)
        if (await hashAsset(image) !== id) throw new Error('本机附件校验失败')
        await remote.put(path, image)
      }
    })
    await remote.put(`${identity}/workspaces/${document}`, bytes)
    const cloudSpace = { id: identity, name: space.name, icon: space.icon }
    const originDefault = !deleted && (space.id === defaultSpaceId || heads.some(head => head.originDefault))
    // 旧客户端不认识分片和目录，拒绝读取 v3 后不会回写不完整的空间。
    const files = workspace.pages.some(page => page.fileKind) || Object.values(workspace.assets).some(asset => asset.parts)
    const record: Head = { version: files ? 3 : deleted || Object.keys(workspace.purgedPages ?? {}).length ? 2 : 1,
      ...(deleted ? { deleted } : {}), space: cloudSpace, document, clock: advance(heads, ledger.device),
      ancestors: ancestry(heads), ...(originDefault ? { originDefault: true } : {}) }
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
    emit({kind:'saved',identity,name:space.name,workspace,direction:deleted?'delete':'upload'})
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
    const ids:string[] = []
    const merged = mergeDocuments(branches, baseline, id=>ids.push(id), local && !pristine && decisions ? { identity, decisions } : undefined)
    const destination = asLocalSpace(ordered[0], identity, local?.space)
    const candidates = [...(local && !pristine ? [local.space] : []), ...ordered.map(head => head.space)]
    const details = (space: ProjectSpace) => JSON.stringify([space.name, space.icon ?? null])
    const changed = candidates.filter(space => details(space) !== previousDetails)
    // 空间名称、图标也要确定性收敛，但不为元数据冲突复制任何文档或空间。
    const chosen = (changed.length ? changed : candidates).sort((a, b) => details(a) < details(b) ? -1 : details(a) > details(b) ? 1 : 0)[0]
    const space = { ...destination, name: chosen.name, icon: chosen.icon }
    if (merged.conflicts && !resolveConflicts) {
      emit({kind:'conflict',identity,name:space.name,ids,branches,local:!!local && !pristine})
      result.conflicts.push(space.name)
      return
    }
    // 先原子安装合并结果，再提交覆盖所有已知版本的时钟；失败时本地仍保有两份文档。
    guard()
    await repo.apply(space, merged.workspace, local)
    result.downloaded++
    const bytes = encode(merged.workspace)
    await publish(space, identity, merged.workspace, bytes, await hashAsset(bytes), heads)
  }

  const identities = [...new Set([...localSpaces.keys(), ...deletions.keys(), ...remoteSpaces.keys(), ...[...missingHeads.values()].map(head => head.space.id)])]
  // 先处理空间删除，恢复到默认空间的文档随后在本轮同步上传。
  const deleting = (id: string) => deletions.has(id) || remoteSpaces.get(id)?.some(head => head.deleted)
  identities.sort((a, b) => Number(!!deleting(b)) - Number(!!deleting(a)))
  for (const [index,id] of identities.entries()) {
    guard()
    try {
      const space = localSpaces.get(id)
      emit({kind:'check',identity:id,name:space?.name ?? remoteSpaces.get(id)?.[0]?.space.name ?? id,position:index+1,total:identities.length})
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
      const deletedHeads = heads.filter(head => head.deleted)
      const markers = [...(deletions.has(id) ? [deletions.get(id)!] : []), ...deletedHeads.map(head => head.deleted!)]
      if (markers.length) {
        if (!repo.rememberDeletion || !repo.remove) throw new Error('同步删除需要升级应用')
        const details = [...markers].sort((a, b) => canonical(a.space) < canonical(b.space) ? -1 : canonical(a.space) > canonical(b.space) ? 1 : 0)[0].space
        const marker: SpaceDeletion = { space: { id, name: details.name, ...(details.icon ? { icon: details.icon } : {}) },
          pages: mergeDeletionPages(...markers.map(marker => marker.pages)) }
        // 必须先持久化删除意图；失败重试不会把空间当成普通缺失空间下载。
        await repo.rememberDeletion(id, marker)
        const candidates: Workspace[] = local ? [local.workspace] : []
        for (const head of maximal.filter(head => !head.deleted)) candidates.push(await retrieve(head))
        const edited = candidates.map(candidate => changedAfterDeletion(candidate, marker)).filter(candidate => candidate.pages.length)
        let replacement: Workspace | undefined
        if (edited.length) {
          const defaultSpace = (await repo.catalog()).spaces.find(space => space.id === defaultSpaceId)
          if (!defaultSpace) throw new Error('找不到默认空间，无法保留未同步修改')
          const replacingDefault = local?.space.id === defaultSpaceId
          const destination = replacingDefault ? createEmptyWorkspace() : await repo.load(defaultSpace.id)
          // 用稳定 ID 复用恢复副本。先保存恢复文档，再删除原空间；任何阶段失败都可安全重试。
          const recovered = recoverDeletedSpace(destination, edited, id)
          if (replacingDefault) replacement = recovered
          else if (recovered !== destination) await repo.apply(defaultSpace, recovered, { space: defaultSpace, workspace: destination })
        }
        if (edited.length) (result.recovered ??= []).push(marker.space.name)
        if (local) await repo.remove(local.space, local.workspace, marker, replacement)
        if (local?.space.id === defaultSpaceId) {
          const renewed = (await repo.catalog()).spaces.find(space => space.id === defaultSpaceId)
          if (!renewed || syncIdOf(renewed) === id) throw new Error('默认空间同步身份尚未更新，请重试')
          const workspace = await repo.load(defaultSpaceId)
          const bytes = encode(workspace)
          await publish(renewed, syncIdOf(renewed), workspace, bytes, await hashAsset(bytes), [])
        }
        // 删除头使用协议 v2，使旧客户端明确停止同步，不能忽略标记后上传旧空间。
        const empty: Workspace = { version: 1, pages: [{ id: 'deleted-home', title: '', parentId: null, icon: 'home', blocks: [], favorite: false, updatedAt: '2000-01-01T00:00:00.000Z' }], homeId: 'deleted-home', assets: {} }
        if (!deletedHeads.some(head => canonical(head.deleted) === canonical(marker) && heads.every(other => other === head || covers(head.clock, other.clock)))) {
          const bytes = encode(empty)
          await publish(marker.space, id, empty, bytes, await hashAsset(bytes), heads, marker)
        }
        continue
      }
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
        if (!deferred) {
          for (const [hash, asset] of Object.entries(local.workspace.assets)) {
            if (asset.parts && storage.getItem(pendingFile(target, hash))) {
              await downloadParts(remote, storage, target, hash, asset, progress)
            }
          }
        }
        ledger.synced[id] = state!
        checkpoint()
        emit({kind:'saved',identity:id,name:local.space.name,workspace:local.workspace,direction:'same'})
      } else if (current && (!local || pristine || state === base)) {
        const received = await retrieve(current)
        guard()
        await repo.apply(asLocalSpace(current, id, local?.space), received, local)
        ledger.synced[id] = currentState!
        checkpoint()
        result.downloaded++
        emit({kind:'saved',identity:id,name:current.space.name,workspace:received,direction:'download'})
      } else if (local && !pristine && (!versions.length || currentState === base && current)) {
        await publish(local.space, id, local.workspace, bytes!, document!, heads)
      } else if (versions.length) {
        await mergeVersions(id, local, versions, heads, pristine)
      }
    } catch (error) {
      const message = typeof error === 'string' ? error : error instanceof Error ? error.message : '同步失败'
      const name = localSpaces.get(id)?.name ?? [...missingHeads.values()].find(head => head.space.id === id)?.space.name ?? id
      guard()
      emit({kind:'failed',identity:id,name})
      result.errors.push(`${name}: ${translate(message)}`)
    }
  }
  return result
}
