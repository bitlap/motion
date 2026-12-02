import { defineConfig, type Plugin } from 'vite'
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

export default defineConfig({
  plugins: [react(), offlineWorkspace()],
  base: './',
  clearScreen: false,
  server: { watch: { ignored: ['**/src-tauri/**'] } },
})
