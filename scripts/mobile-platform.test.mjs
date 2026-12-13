import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

async function platform(target, native, navigatorPlatform, distribution = 'direct') {
  const result = await build({
    entryPoints: ['frontend/src/platform/runtime.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
    define: { 'import.meta.env.VITE_MOTION_DISTRIBUTION': JSON.stringify(distribution), 'import.meta.env.VITE_MOTION_PLATFORM': JSON.stringify(target), 'navigator.platform': JSON.stringify(navigatorPlatform) },
    plugins: [{ name: 'runtime', setup(build) {
      build.onResolve({ filter: /^@tauri-apps\/api\/core$/ }, () => ({ path: 'core', namespace: 'fixture' }))
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `export const isTauri = () => ${native}` }))
    } }],
  })
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)
}

test('iPhone 和使用 Mac 标识的 iPad 均按 iOS 能力处理，不启用桌面更新', async () => {
  for (const userAgent of ['iPhone', 'MacIntel']) {
    const runtime = await platform('ios', true, userAgent)
    assert.equal(runtime.isIOS, true)
    assert.equal(runtime.isDesktop, false)
    assert.equal(runtime.isNative, true)
    assert.equal(runtime.supportsICloud, true)
    assert.equal(runtime.supportsUpdater, false)
  }
})

test('Windows 原生环境保持桌面功能，不启用 iCloud', async () => {
  const runtime = await platform('windows', true, 'Win32')
  assert.equal(runtime.isDesktop, true)
  assert.equal(runtime.supportsICloud, false)
  assert.equal(runtime.supportsUpdater, true)
})

test('浏览器即使使用 Mac 或 iPhone 标识，也不启用原生能力', async () => {
  for (const target of ['ios', 'macos', '']) {
    const runtime = await platform(target, false, 'MacIntel')
    assert.equal(runtime.isNative, false)
    assert.equal(runtime.isIOS, false)
    assert.equal(runtime.isDesktop, false)
    assert.equal(runtime.supportsICloud, false)
  }
})

test('iOS 工程只申请移动能力，保留独立的桌面权限', async () => {
  const { readFile } = await import('node:fs/promises')
  const desktop = JSON.parse(await readFile('native/capabilities/default.json', 'utf8'))
  const mobile = JSON.parse(await readFile('native/capabilities/ios.json', 'utf8'))
  assert.ok(!desktop.platforms.includes('iOS'))
  assert.deepEqual(mobile.platforms, ['iOS'])
  assert.ok(!mobile.permissions.some(item => /start-dragging|destroy|fs:allow-write-file/.test(item)))
  for (const permission of ['share-file', 'print-document', 'open-url', 'finish-save']) {
    assert.ok(mobile.permissions.includes(`motion-mobile:allow-${permission}`))
  }
})

test('画板双指缩放保持内容锚点，双指平移不改变比例，并限制缩放范围', async () => {
  const result = await build({ entryPoints: ['frontend/src/shared/editor/board/touch-viewport.ts'], bundle: true, write: false, format: 'esm', platform: 'node' })
  const { pinchViewport } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)
  const view = { x: 20, y: 30, scale: 1 }
  const start = [{ x: 0, y: 0 }, { x: 100, y: 0 }]
  assert.deepEqual(pinchViewport(view, start, [{ x: 10, y: 10 }, { x: 110, y: 10 }], .1, 4), { x: 30, y: 40, scale: 1 })
  const scaled = pinchViewport(view, start, [{ x: -50, y: 0 }, { x: 150, y: 0 }], .1, 4)
  assert.equal(scaled.scale, 2)
  assert.equal((50 - scaled.x) / scaled.scale, (50 - view.x) / view.scale)
  assert.equal(pinchViewport(view, start, [{ x: -500, y: 0 }, { x: 500, y: 0 }], .1, 4).scale, 4)
  assert.equal(pinchViewport(view, start, [{ x: 0, y: 0 }, { x: 0, y: 0 }], .1, 4).scale, .1)
})

test('画板拖拽复用吸附后的预览，并跟随辅助线、修饰键和目标图形变化', async () => {
  const result = await build({ entryPoints: ['frontend/src/shared/editor/board/move-preview.ts'], bundle: true, write: false, format: 'esm', platform: 'node' })
  const { createMovePreview } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)
  const box = { id: 'moving', kind: 'rectangle', x: 0, y: 0, width: 20, height: 20 }
  const other = { ...box, id: 'target', x: 100, y: 100 }
  const boxes = new Map([[box.id, box], [other.id, other]])
  const move = createMovePreview([box])
  const snapped = move(98, 102, boxes, 7)
  assert.deepEqual(snapped.changes, [{ ...box, x: 100, y: 100 }])
  assert.equal(snapped.guides.length, 2)
  assert.equal(move(101, 97, boxes, 7), snapped)
  const free = move(100, 100, boxes)
  assert.deepEqual(free.changes, snapped.changes)
  assert.deepEqual(free.guides, [])
  assert.deepEqual(move(98, 102, boxes).changes, [{ ...box, x: 98, y: 102 }])
  assert.deepEqual(move(98, 102, boxes, 7), snapped)

  const replaced = new Map(boxes).set(other.id, { ...other, x: 140, y: 140 })
  const updated = move(98, 102, replaced, 7)
  assert.deepEqual(updated.changes, [{ ...box, x: 98, y: 102 }])
  assert.deepEqual(updated.guides, [])
})

// 相同平台、相同资料能力，只按分发渠道关闭应用内安装器。
test('macOS 商店版仅使用 Apple 更新，DMG 继续支持桌面更新', async () => {
  for (const distribution of ['app-store', 'direct']) {
    const runtime = await platform('macos', true, 'MacIntel', distribution)
    assert.equal(runtime.isDesktop, true)
    assert.equal(runtime.supportsICloud, true)
    assert.equal(runtime.isMacAppStore, distribution === 'app-store')
    assert.equal(runtime.supportsUpdater, distribution === 'direct')
  }
})
