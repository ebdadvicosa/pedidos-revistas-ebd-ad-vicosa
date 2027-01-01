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

// V1.4 — mantém o mesmo escopo do PWA; FCM exibe somente avisos genéricos.
let ebdPushReady=false;
try {
  importScripts('./js/push-config.js?v=1.4.1','https://www.gstatic.com/firebasejs/11.10.0/firebase-app-compat.js','https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging-compat.js');
  firebase.initializeApp(self.EBD_PUSH_CONFIG);
  firebase.messaging();
  ebdPushReady=true;
} catch (_) {
  // A instalação e a navegação do PWA continuam mesmo se o FCM estiver indisponível.
}
self.addEventListener('message',event=>{
  if(event.data==='EBD_PUSH_READY'&&event.ports[0])event.ports[0].postMessage(ebdPushReady);
});
