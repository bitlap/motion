import { defineConfig, type Plugin } from 'vite'
import { fileURLToPath } from 'node:url'
import desktopConfig from '../native/tauri.conf.json'
import iosConfig from '../native/tauri.ios.conf.json'
import react from '@vitejs/plugin-react'

function offlineWorkspace(): Plugin {
  return {
    name: 'motion-offline',
    enforce: 'post',
    apply: 'build',
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle).filter(name => name.startsWith('assets/'))
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `
const scope = self.registration.scope
const cacheKey = 'motion:' + scope + ':' + ${JSON.stringify(assets.join('|'))}
const files = new Set(${JSON.stringify(['index.html', 'motion.svg', ...assets])}.map(path => new URL(path, scope).href))
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheKey).then(cache => cache.addAll([...files])).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('motion:' + scope + ':') && key !== cacheKey)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () =>
      (await caches.open(cacheKey)).match(new URL('index.html', scope)).then(response => response || Response.error())
    ))
  } else if (files.has(request.url)) {
    event.respondWith(caches.open(cacheKey).then(cache => cache.match(request)).then(response => response || fetch(request)))
  }
})
`,
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), offlineWorkspace()],
  define: {
    'import.meta.env.VITE_MOTION_DISTRIBUTION': JSON.stringify(mode === 'macos-store' ? 'app-store' : 'direct'),
    'import.meta.env.VITE_MOTION_VERSION': JSON.stringify(mode === 'ios' ? iosConfig.version : desktopConfig.version),
    'import.meta.env.VITE_MOTION_PLATFORM': JSON.stringify(['ios', 'android'].includes(mode) ? mode : mode === 'macos-store' ? 'macos' : process.env.TAURI_ENV_PLATFORM ?? ''),
  },
  base: './',
  build: {
    outDir: fileURLToPath(new URL(['ios', 'android', 'macos-store'].includes(mode) ? `../dist-${mode}` : '../dist', import.meta.url)),
    emptyOutDir: true,
    ...(mode === 'ios' ? { target: 'safari16.4', cssTarget: 'safari16.4' } : {}),
    ...(mode === 'android' ? { target: 'chrome111', cssTarget: 'chrome111' } : {}),
  },
  clearScreen: false,
  server: { host: process.env.TAURI_DEV_HOST || '127.0.0.1', strictPort: true, port: 1420, watch: { ignored: ['**/native/**'] } },
}))
