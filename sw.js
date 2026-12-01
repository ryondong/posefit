// Cache the shell and the catalogue; never cache API replies.
const SHELL = 'posefit-shell-v13';
const FILES = [
  '.', 'index.html', 'style.css?v13', 'app.js?v13', 'manifest.webmanifest',
  'data/poses.json', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== SHELL).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // model APIs and their result blobs: network first
  if (/nano-gpt|openai|googleapis|volces|x\.ai/.test(url.hostname)) {
    event.respondWith(fetch(request).catch(() => caches.match(request)));
    return;
  }
  // image proxies: cache after first use
  if (url.hostname === 'images.weserv.nl') {
    event.respondWith(caches.open('posefit-img').then(async cache => {
      const hit = await cache.match(request);
      if (hit) return hit;
      const reply = await fetch(request);
      if (reply.ok) cache.put(request, reply.clone());
      return reply;
    }));
    return;
  }
  if (url.hostname !== self.location.hostname) return;

  event.respondWith(
    caches.match(request).then(hit => hit || fetch(request).then(reply => {
      if (reply.ok && url.pathname.includes('/data/')) {
        const copy = reply.clone();
        caches.open(SHELL).then(c => c.put(request, copy));
      }
      return reply;
    }).catch(() => caches.match('index.html')))
  );
});
