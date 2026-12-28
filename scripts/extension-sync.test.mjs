import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: ['frontend/src/shared/extensions/sync/protocol.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})
const { synchronize, unlock } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64')
)
const signal = new AbortController().signal
const a = 'a'.repeat(32),
  b = 'b'.repeat(32)
function remote() {
  const files = new Map()
  return {
    files,
    puts: 0,
    async listHeads() {
      return [...files.keys()].filter((k) => k.includes('/devices/'))
    },
    async put(k, v) {
      this.puts++
      files.set(k, v)
    },
    async get(k) {
      return files.get(k)
    },
  }
}
function client() {
  const bodies = new Map()
  return {
    calendar: { showLunar: false, holidayRegion: 'CN' },
    favorites: [],
    boards: [],
    bodies,
    async save(calendar, boards) {
      Object.assign(this, { calendar, boards })
    },
    async read(uid) {
      return bodies.get(uid)
    },
    async apply({ asset, ...item }, expected, bytes) {
      this.favorites = this.favorites.filter((f) => f.uid !== item.uid)
      if (item.groups.length) this.favorites.push(item)
      if (bytes.length) bodies.set(item.uid, bytes)
    },
  }
}

test('新设备拉取日历偏好，离线修改不同字段可以合并，重试不重复写入', async () => {
  const store = remote(),
    left = client(),
    right = client()
  const push = () => synchronize('calendar', a, store, left, signal)
  const pull = () => synchronize('calendar', b, store, right, signal)
  left.calendar.showLunar = true
  await push()
  await pull()
  assert.equal(right.calendar.showLunar, true)
  left.calendar.holidayRegion = 'US'
  right.calendar.showLunar = false
  await push()
  await pull()
  await push()
  assert.deepEqual(left.calendar, { showLunar: false, holidayRegion: 'US' })
  assert.deepEqual(left.calendar, right.calendar)
  const before = store.puts
  await pull()
  assert.equal(store.puts, before)
})

test('收藏与图片按需加密传输，错误口令不能覆盖云端，分组修改和取消收藏跨设备生效', async () => {
  const store = remote(),
    left = client(),
    right = client()
  const pass = await unlock('test-only'),
    other = await unlock('test-only')
  const push = () => synchronize('clipboard', a, store, left, signal, pass)
  const pull = () => synchronize('clipboard', b, store, right, signal, other)
  left.boards = ['private-board']
  for (const [uid, kind] of [
    [a, 'image'],
    [b, 'code'],
  ]) {
    const bytes = new TextEncoder().encode('secret-' + kind)
    left.bodies.set(uid, bytes)
    left.favorites.push({ uid, kind, stamp: 1234567, size: bytes.length, groups: left.boards, source: 'app', format: kind })
  }
  left.bodies.set('ordinary', new Uint8Array([1]))
  assert.equal((await push()).count, 2)
  for (const [path, bytes] of store.files) {
    assert.match(path, /^extensions\/v1\/clipboard\//)
    assert.doesNotMatch(new TextDecoder().decode(bytes), /private-board|secret-/)
  }
  const before = store.puts
  await assert.rejects(synchronize('clipboard', b, store, right, signal, await unlock('wrong')), /口令/)
  assert.equal(store.puts, before)
  assert.equal(right.bodies.size, 0)
  await pull()
  assert.equal(right.bodies.size, 2)
  assert.deepEqual(right.bodies.get(a), left.bodies.get(a))
  assert.deepEqual(left.boards, right.boards)
  right.favorites = right.favorites.filter((x) => x.uid === a)
  right.favorites[0].groups = ['design']
  await pull()
  await push()
  assert.deepEqual(left.favorites, right.favorites)
  assert.equal(left.bodies.size, 3)
  assert.equal([...store.files.keys()].filter((k) => k.includes('/assets/')).length, 2)
})

test('暂停和失败不发布不完整的设备版本，损坏对象拒绝应用', async () => {
  const store = remote(),
    local = client()
  const control = new AbortController()
  control.abort()
  await assert.rejects(synchronize('calendar', a, store, local, control.signal))
  assert.equal(store.puts, 0)
  const put = store.put
  store.put = async function (k, v) {
    if (k.includes('/devices/')) throw Error('offline')
    await put.call(this, k, v)
  }
  await assert.rejects(synchronize('calendar', a, store, local, signal))
  assert.deepEqual(await store.listHeads(), [])
  store.put = put
  await synchronize('calendar', a, store, local, signal)
  store.files.set([...store.files.keys()][0], new Uint8Array([0]))
  await assert.rejects(synchronize('calendar', b, store, client(), signal), /数据异常/)
})
