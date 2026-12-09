import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'

// Bundle the actual adapter, replacing only native IPC and local blob helpers.
const bundled = await build({
  entryPoints: ['src/sync/objectStorage.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{ name: 'native-fixture', setup(build) {
    build.onResolve({ filter: /^@tauri-apps\/api\/core$/ }, () => ({ path: 'ipc', namespace: 'fixture' }))
    build.onResolve({ filter: /data\/storage$/ }, () => ({ path: 'blob', namespace: 'fixture' }))
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: path === 'ipc'
      ? 'export const invoke = (...args) => globalThis.nativeInvoke(...args)'
      : 'export const blobBuffer = bytes => new Uint8Array(bytes).buffer' }))
  } }],
})
const adapter = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)
let account = 'account-a', available = true, calls
const memory = new Map()
globalThis.localStorage = { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: k => memory.delete(k) }
const cos = { provider: 'cos', bucket: 'bucket', region: 'region', prefix: 'motion', endpoint: '', pathStyle: false }
function reset() {
  memory.clear(); calls = []; account = 'account-a'; available = true
  globalThis.nativeInvoke = async (command, args, options) => {
    calls.push({ command, args, options })
    if (command === 'storage_connections') return { active: 'cos', cos, s3: null }
    if (command === 'icloud_status') return { available, scope: available ? account : null, message: available ? 'Ready' : 'Unavailable' }
    if (command === 'icloud_sync_get') return new Uint8Array([1, 2]).buffer
    if (command === 'icloud_sync_list') return ['space/devices/a.json']
  }
}
async function connect() {
  const connections = await adapter.loadStorageConnections()
  await adapter.saveStorageConfig({ ...connections.icloud, secretId: '', secretKey: '', token: '' })
}

test('connect persists iCloud selection, and disconnect never resumes an old S3/COS profile', async () => {
  reset(); await connect()
  assert.equal((await adapter.loadStorageConnections()).active, 'icloud')
  assert.equal((await adapter.disconnectStorage('icloud')).active, null)
  assert.equal((await adapter.loadStorageConnections()).active, null)
  assert.ok(!calls.some(c => /icloud_sync_(put|get|list)/.test(c.command)))
})
test('account change and sign-out pause sync without deleting the remembered account', async () => {
  reset(); await connect(); account = 'account-b'
  const changed = await adapter.loadStorageConnections()
  assert.equal(changed.active, null)
  assert.match(changed.icloudStatus.message, /账户已更改/)
  available = false
  const signedOut = await adapter.loadStorageConnections()
  assert.equal(signedOut.active, null)
  assert.equal(signedOut.icloudStatus.selected, true)
  available = true; account = 'account-a'
  assert.equal((await adapter.loadStorageConnections()).active, 'icloud')
})
test('account changing during connect is rejected', async () => {
  reset()
  const connections = await adapter.loadStorageConnections(); account = 'account-b'
  await assert.rejects(adapter.saveStorageConfig({ ...connections.icloud }), /账户已更改/)
  assert.equal((await adapter.loadStorageConnections()).active, 'cos')
})
test('iCloud adapter routes binary data, keys and account scope exclusively to native iCloud IPC', async () => {
  reset(); await connect()
  const config = (await adapter.loadStorageConnections()).icloud
  const store = adapter.storageSyncStore(config)
  assert.deepEqual([...await store.get('assets/key')], [1, 2])
  assert.deepEqual(await store.listHeads(), ['space/devices/a.json'])
  await store.put('space/devices/a.json', new Uint8Array([3, 4]))
  const write = calls.find(c => c.command === 'icloud_sync_put')
  assert.equal(write.options.headers['x-motion-scope'], 'account-a')
  assert.equal(decodeURIComponent(write.options.headers['x-motion-key']), 'space/devices/a.json')
  assert.deepEqual([...new Uint8Array(write.args)], [3, 4])
  assert.equal(adapter.storageTarget(config), 'icloud:account-a')
  assert.ok(!calls.some(c => c.command.startsWith('storage_sync_')))
})
test('only explicit missing-object errors are treated as absent; download failures propagate', async () => {
  reset()
  const store = adapter.storageSyncStore((await adapter.loadStorageConnections()).icloud)
  globalThis.nativeInvoke = async () => { throw { objectMissing: true } }
  assert.equal(await store.get('assets/key'), undefined)
  globalThis.nativeInvoke = async () => { throw { message: 'Download pending' } }
  await assert.rejects(store.get('assets/key'), /Download pending/)
})

test('saving COS explicitly switches away from iCloud and preserves COS IPC routing', async () => {
  reset(); await connect()
  const saved = await adapter.saveStorageConfig({ ...cos, secretId: 'fixture-id', secretKey: 'fixture-key', token: '' })
  assert.equal(saved.active, 'cos')
  assert.equal(saved.icloudStatus.selected, false)
  const store = adapter.storageSyncStore(saved.cos)
  await store.put('space/devices/a.json', new Uint8Array([5]))
  assert.ok(calls.some(call => call.command === 'storage_save_config'))
  assert.ok(calls.some(call => call.command === 'storage_sync_put'))
})

test('an unavailable iCloud account cannot replace the active COS connection', async () => {
  reset()
  const profile = (await adapter.loadStorageConnections()).icloud
  available = false
  await assert.rejects(adapter.saveStorageConfig(profile), /Unavailable/)
  assert.equal((await adapter.loadStorageConnections()).active, 'cos')
})

test('iCloud also accepts serialized binary IPC responses and separates account ledgers', async () => {
  reset()
  const config = (await adapter.loadStorageConnections()).icloud
  const store = adapter.storageSyncStore(config)
  globalThis.nativeInvoke = async () => [6, 7]
  assert.deepEqual([...await store.get('assets/key')], [6, 7])
  assert.notEqual(adapter.storageSyncScope(config), adapter.storageSyncScope({ ...config, endpoint: 'account-b' }))
})

test('Bundle ID, native container, entitlements, and build metadata stay consistent', async () => {
  const [config, signing, entitlements, info, native, ignore] = await Promise.all([
    readFile('src-tauri/tauri.conf.json', 'utf8').then(JSON.parse),
    readFile('src-tauri/tauri.icloud.conf.json', 'utf8').then(JSON.parse),
    readFile('src-tauri/Entitlements.icloud.plist', 'utf8'),
    readFile('src-tauri/Info.icloud.plist', 'utf8'),
    readFile('src-tauri/src/icloud.rs', 'utf8'),
    readFile('.gitignore', 'utf8'),
  ])
  const container = `iCloud.${config.identifier}`
  const valueAfterKey = (plist, key) => {
    const marker = `<key>${key}</key>`
    assert.ok(plist.includes(marker), `Missing ${key}`)
    return plist.slice(plist.indexOf(marker) + marker.length).trimStart()
  }
  for (const key of ['com.apple.developer.icloud-container-identifiers', 'com.apple.developer.ubiquity-container-identifiers']) {
    const array = valueAfterKey(entitlements, key).match(/^<array>([\s\S]*?)<\/array>/)?.[1]
    assert.ok(array?.includes(`<string>${container}</string>`), `${key} must match the Bundle ID`)
  }
  const team = valueAfterKey(entitlements, 'com.apple.developer.team-identifier').match(/^<string>([^<]+)<\/string>/)?.[1]
  assert.ok(team)
  assert.ok(valueAfterKey(entitlements, 'com.apple.application-identifier').startsWith(`<string>${team}.${config.identifier}</string>`))
  assert.ok(info.includes(`<key>${container}</key>`))
  assert.ok(native.includes(`const CONTAINER: &str = "${container}"`))
  assert.equal(signing.bundle.macOS.files['embedded.provisionprofile'], '.signing/Motion.provisionprofile')
  assert.ok(ignore.split('\n').includes('src-tauri/.signing/'))
})
