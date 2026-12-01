/// <reference types="@sveltejs/kit" />
// Makes easycut installable and usable offline:
//  - the app itself is cached when the service worker installs (new version = new cache);
//  - the ffmpeg engine and speech runtime from cdn.jsdelivr.net are cached the first time
//    they're used (their URLs include the version, so they never change);
//  - the speech models are cached by transformers.js itself.
// Videos are never fetched over the network, so nothing here touches them.
import { build, files, version } from '$service-worker';

const APP = `easycut-app-${version}`;
const CDN = 'easycut-cdn-v1';

// The bundled ONNX .wasm isn't deployed (see static/.assetsignore); the runtime loads it from the CDN.
const ASSETS = ['/', ...build.filter((f) => !f.endsWith('.wasm')), ...files.filter((f) => !/\/(_headers|\.assetsignore)$/.test(f))];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(APP).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('easycut-app-') && k !== APP).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    // Pages: try the network (to pick up a new version), fall back to the cached app shell.
    if (req.mode === 'navigate') {
      event.respondWith(fetch(req).catch(async () => (await caches.match('/', { cacheName: APP })) || Response.error()));
      return;
    }
    if (ASSETS.includes(url.pathname)) {
      event.respondWith(caches.match(url.pathname, { cacheName: APP }).then((hit) => hit || fetch(req)));
    }
    return;
  }

  if (url.hostname === 'cdn.jsdelivr.net') {
    event.respondWith(
      caches.open(CDN).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
    );
  }
});
