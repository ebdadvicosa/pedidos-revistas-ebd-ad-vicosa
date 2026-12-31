/* O aplicativo depende da conexão com o Google. Sem CacheStorage,
   sem armazenamento de credenciais, sem modo offline para pedidos. */
'use strict';
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      !url.href.startsWith(self.registration.scope) || request.mode === 'navigate') return;
  if (!['style', 'script', 'image', 'font'].includes(request.destination)) return;
  event.respondWith(fetch(request));
});
