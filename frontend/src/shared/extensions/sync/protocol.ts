import type { ExtensionId } from '../preferences'
import type { SyncStore } from '../../sync/sync-spaces'
import { calendarOptions, holidayRegions } from '../calendar-settings'

const utf8 = new TextEncoder()
const encode = (data: unknown) => utf8.encode(JSON.stringify(data))
const parse = (bytes: Uint8Array) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
const deviceId = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s)
const hashId = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
export const randomDevice = () => hex(crypto.getRandomValues(new Uint8Array(16)))
async function digest(bytes: Uint8Array) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))))
}
function check(test: unknown): asserts test {
  if (!test) throw new Error('扩展同步数据异常')
}

// 口令只在解锁时使用。每个写入端使用独立随机盐，密文自带盐和随机 IV，设备间无需交换密钥文件。
export async function unlock(password: string) {
  const secret = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveKey'])
  const keys = new Map<string, CryptoKey>()
  const salt = crypto.getRandomValues(new Uint8Array(16))
  async function derive(s: Uint8Array) {
    const id = hex(s)
    let key = keys.get(id)
    if (!key) {
      key = await crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt: new Uint8Array(s), iterations: 600000, hash: 'SHA-256' },
        secret,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      )
      keys.set(id, key)
    }
    return key
  }
  return {
    async seal(bytes: Uint8Array, context: string) {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const cipher = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: utf8.encode(context) },
        await derive(salt),
        new Uint8Array(bytes),
      )
      const out = new Uint8Array(28 + cipher.byteLength)
      out.set(salt)
      out.set(iv, 16)
      out.set(new Uint8Array(cipher), 28)
      return out
    },
    async open(bytes: Uint8Array, context: string) {
      check(bytes.length >= 44)
      try {
        return new Uint8Array(
          await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: bytes.slice(16, 28), additionalData: utf8.encode(context) },
            await derive(bytes.slice(0, 16)),
            bytes.slice(28),
          ),
        )
      } catch {
        throw new Error('同步口令错误或密文损坏')
      }
    },
  }
}
export type Cipher = Awaited<ReturnType<typeof unlock>>
export type Favorite = {
  uid: string
  kind: string
  size: number
  format: string
  source: string
  groups: string[]
  stamp: number
  asset?: string
}
type Value = Favorite | string | boolean | null
type Row = { key: string; rev: number; device: string; value: Value }
export type Local = {
  calendar: Record<string, string | boolean>
  favorites: Favorite[]
  boards: string[]
  read: (uid: string) => Promise<Uint8Array>
  apply: (item: Favorite, expected: string[], body: Uint8Array) => Promise<void>
  save: (settings: Local['calendar'], boards: string[]) => Promise<void>
}
function valid(plugin: ExtensionId, { key, value: v, rev, device }: Row) {
  check(Number.isSafeInteger(rev) && rev > 0 && deviceId(device) && typeof key === 'string')
  if (plugin === 'calendar') {
    check(
      key === 'holidayRegion'
        ? typeof v === 'string' && Object.hasOwn(holidayRegions, v)
        : Object.hasOwn(calendarOptions, key) && typeof v === 'boolean',
    )
  } else if (key.startsWith('board:')) check(key.length > 6 && (v === true || v === null))
  else {
    check(deviceId(key))
    if (v === null) return
    check(
      typeof v === 'object' &&
        v.uid === key &&
        hashId(v.asset) &&
        Number.isSafeInteger(v.stamp) &&
        Number.isSafeInteger(v.size) &&
        v.size > 0 &&
        typeof v.source === 'string' &&
        typeof v.format === 'string' &&
        ['image', 'text', 'link', 'color', 'code', 'file'].includes(v.kind) &&
        Array.isArray(v.groups) &&
        v.groups.length &&
        v.groups.every((g) => typeof g === 'string' && g.length),
    )
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const sorted = (rows: Map<string, Row>) =>
  Array.from(rows.values()).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))

// 每台设备只覆盖自己的指针。已发布清单同时是该设备的上次合并基线，删除标记防止离线设备复活旧收藏。
export async function synchronize(
  plugin: ExtensionId,
  device: string,
  store: SyncStore,
  local: Local,
  signal: AbortSignal,
  cipher?: Cipher,
  manifests?: Map<string, Uint8Array>,
) {
  check(deviceId(device) && (plugin === 'clipboard') === !!cipher)
  const root = 'extensions/v1/' + plugin + '/'
  const folder = plugin === 'calendar' ? 'settings/' : 'items/'
  const own = root + 'devices/' + device + '.json'
  async function get(path: string, hash?: string) {
    signal.throwIfAborted()
    const bytes = await store.get(path)
    check(bytes && (!hash || (await digest(bytes)) === hash))
    return bytes
  }
  async function upload(dir: string, bytes: Uint8Array, context: string) {
    const data = cipher ? await cipher.seal(bytes, context) : bytes
    const hash = await digest(data)
    signal.throwIfAborted()
    await store.put(root + dir + hash, data)
    return hash
  }
  const base = new Map<string, Row>(),
    merged = new Map<string, Row>()
  function merge(row: Row) {
    valid(plugin, row)
    const prior = merged.get(row.key)
    if (!prior || prior.rev < row.rev || (prior.rev === row.rev && prior.device < row.device)) merged.set(row.key, row)
  }
  signal.throwIfAborted()
  const heads = await store.listHeads()
  for (const path of heads) {
    check(
      path.startsWith(root + 'devices/') && path.endsWith('.json') && deviceId(path.slice((root + 'devices/').length, -5)),
    )
    const head = parse(await get(path))
    check(head.version === 1 && hashId(head.hash))
    const pathToManifest = root + folder + head.hash
    let bytes = manifests?.get(pathToManifest)
    if (!bytes) {
      bytes = await get(pathToManifest, head.hash)
      if (manifests && bytes.length <= 1024 * 1024) {
        if (manifests.size >= 8) manifests.clear()
        manifests.set(pathToManifest, bytes)
      }
    }
    const rows = parse(cipher ? await cipher.open(bytes, path) : bytes)
    check(Array.isArray(rows))
    for (const row of rows) {
      merge(row)
      if (path === own) base.set(row.key, row)
    }
  }
  function edit(key: string, value: Value) {
    const prev = base.get(key)
    if (same(prev?.value, value) || same(merged.get(key)?.value, value)) return
    merge({ key, value, device, rev: (prev?.rev ?? 0) + 1 })
  }
  const current = new Map(local.favorites.map((f) => [f.uid, f]))
  if (plugin === 'calendar') {
    // 首次连接优先采用远端值，避免新设备的默认偏好覆盖已有设置。
    for (const [key, value] of Object.entries(local.calendar)) if (base.has(key) || !merged.has(key)) edit(key, value)
  } else {
    for (const name of local.boards) edit('board:' + name, true)
    for (const f of current.values()) {
      const old = (base.get(f.uid)?.value || merged.get(f.uid)?.value) as Favorite | undefined
      let asset = old?.asset
      if (!asset) {
        signal.throwIfAborted()
        const bytes = await local.read(f.uid)
        check(bytes.length === f.size)
        asset = await upload('assets/', bytes, f.uid)
      }
      // 收藏正文创建后不可变，只有分组会变化。避免不同平台 JSON 字段顺序触发重复写入。
      if (!same(old?.groups, f.groups) || base.get(f.uid)?.value === null) edit(f.uid, { ...f, asset })
    }
    for (const { key, value } of base.values())
      if (value !== null && (key.startsWith('board:') ? !local.boards.includes(key.slice(6)) : !current.has(key)))
        edit(key, null)
  }
  const calendar = { ...local.calendar },
    boards = new Set(local.boards)
  let count = 0,
    size = 0
  for (const { key, value } of merged.values()) {
    signal.throwIfAborted()
    if (plugin === 'calendar') {
      calendar[key] = value as string | boolean
      count++
    } else if (key.startsWith('board:')) {
      if (value) boards.add(key.slice(6))
      else boards.delete(key.slice(6))
    } else {
      const f = value as Favorite | null,
        prev = current.get(key)
      if (f) {
        count++
        size += f.size
      }
      if ((!f && !prev) || same(prev?.groups, f?.groups)) continue
      const bytes = f && !prev ? await cipher!.open(await get(root + 'assets/' + f.asset, f.asset), key) : new Uint8Array()
      signal.throwIfAborted()
      await local.apply(f ?? { ...prev!, groups: [] }, prev?.groups ?? [], bytes)
    }
  }
  signal.throwIfAborted()
  if (!same(calendar, local.calendar) || !same([...boards], local.boards)) await local.save(calendar, [...boards])
  const rows = sorted(merged)
  const payload = encode(rows)
  if (!heads.includes(own) || !same(rows, sorted(base))) {
    const hash = await upload(folder, payload, own)
    signal.throwIfAborted()
    await store.put(own, encode({ version: 1, hash }))
  }
  return { count, size: size + payload.length, time: Date.now() }
}
