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
// Registrado antes do SDK. Aceita apenas links da própria instalação e IDs opacos.
// O SDK fornece o link também ao mecanismo padrão para versões anteriores.
self.addEventListener('notificationclick',event=>{
  const raw=event.notification.data?.FCM_MSG?.fcmOptions?.link;
  if(typeof raw!=='string')return;
  let url;try{url=new URL(raw);}catch(_){return;}
  const scope=new URL(self.registration.scope);
  if(url.origin!==scope.origin||url.pathname!==scope.pathname||url.search||!/^#notificacao=(central|[a-f0-9]{64})$/.test(url.hash))return;
  event.stopImmediatePropagation();event.notification.close();
  event.waitUntil((async()=>{
    const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for(const client of clients){
      const current=new URL(client.url);
      if(current.origin===scope.origin&&current.pathname===scope.pathname&&!current.search){
        try{
          // Um aplicativo aberto recebe o destino sem recarregar nem descartar dados da tela.
          const ack=await new Promise(resolve=>{
            const channel=new MessageChannel();
            const finish=value=>{clearTimeout(timer);channel.port1.close();resolve(value);};
            const timer=setTimeout(()=>finish(false),1200);
            channel.port1.onmessage=e=>finish(e.data===true);
            try{client.postMessage({type:'EBD_NOTIFICATION_CLICK',id:url.hash.slice('#notificacao='.length)},[channel.port2]);}catch(_){finish(false);}
          });
          if(ack){await client.focus();return;}
          const next=await client.navigate(url.href);if(next){await next.focus();return;}
        }catch(_){}
      }
    }
    await self.clients.openWindow(url.href);
  })());
});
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
