(() => {
  'use strict';
  const ORIGIN='https://ebdadvicosa.github.io', PATH='/pedidos-revistas-ebd-ad-vicosa/';
  const TOKEN='ebd-h4g.session', VERIFIER='ebd-h4g.verifier';
  const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
  const randomHex=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
  const isToken=v=>typeof v==='string'&&/^[A-F0-9]{64}$/.test(v);
  let peer, peerOrigin, connection, channel, iframe;
  const pending=new Map();
  function check(){
    if(location.origin!==ORIGIN||!location.pathname.startsWith(PATH)||window.top!==window.self)
      throw new Error('Abra o aplicativo pelo endereço oficial do GitHub Pages.');
    if(!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(window.APP_CONFIG?.GAS_WEB_APP_URL||''))
      throw new Error('Endereço do Apps Script não configurado.');
  }
  function connect(){
    check();
    if(connection)return connection;
    channel=randomHex().toUpperCase();
    connection=new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{iframe?.remove();connection=null;peer=null;reject(new Error('O Apps Script não respondeu. Verifique a implantação e tente novamente.'));},25000);
      const nonce=channel;
      function receive(e){
        if(!/^https:\/\/(?:[a-z0-9-]+-)?script\.googleusercontent\.com$/i.test(e.origin))return;
        const d=e.data;
        if(!d||d.channel!==nonce||nonce!==channel)return;
        if(d.type==='ebd:ready'&&!peer){
          peer=e.source;peerOrigin=e.origin;clearTimeout(timeout);resolve();return;
        }
        if(e.source!==peer||e.origin!==peerOrigin||!pending.has(d.id))return;
        const item=pending.get(d.id);
        pending.delete(d.id);clearTimeout(item.timer);
        if(d.type!=='ebd:result'||typeof d.result!=='string'){item.reject(new Error('Falha de comunicação com o Apps Script.'));return;}
        try{item.resolve(JSON.parse(d.result));}catch(_){item.reject(new Error('Resposta inválida do Apps Script.'));}
      }
      window.addEventListener('message',receive);
      iframe=document.createElement('iframe');
      iframe.title='Conexão segura com a AD Viçosa';
      iframe.setAttribute('aria-hidden','true');
      iframe.tabIndex=-1;
      iframe.style.cssText='position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;border:0';
      iframe.referrerPolicy='no-referrer';
      iframe.src=window.APP_CONFIG.GAS_WEB_APP_URL+'?bridge='+channel;
      document.body.append(iframe);
    });
    return connection;
  }
  async function request(data){
    await connect();
    return new Promise((resolve,reject)=>{
      const id=crypto.randomUUID();
      const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Aguarde e tente novamente. O servidor pode ainda estar processando a solicitação.'));},40000);
      pending.set(id,{resolve,reject,timer});
      try{peer.postMessage({type:'ebd:rpc',channel,id,payload:JSON.stringify({token:sessionStorage.getItem(TOKEN),data})},peerOrigin);}
      catch(e){clearTimeout(timer);pending.delete(id);reject(e);}
    });
  }
  async function initialize(){
    check();
    const params=new URLSearchParams(location.hash.slice(1));
    if(params.has('ticket')||params.has('login')){
      history.replaceState(null,'',location.pathname);
      const verifier=sessionStorage.getItem(VERIFIER);
      sessionStorage.removeItem(VERIFIER);
      sessionStorage.removeItem(TOKEN);
      if(params.has('login'))return {ok:false,message:params.get('login')==='nao_autorizado'?'Conta não autorizada. Solicite o cadastro à tesouraria.':'Não foi possível entrar. Tente novamente.'};
      if(!isToken(params.get('ticket'))||!verifier)return {ok:false,message:'Entrada expirada. Tente entrar novamente na mesma aba.'};
      const r=await request({action:'loginRedeem',ticket:params.get('ticket'),verifier});
      if(!r.ok||!isToken(r.token))return {ok:false,message:r.message||'Não foi possível entrar.'};
      sessionStorage.setItem(TOKEN,r.token);
    }
    return {ok:isToken(sessionStorage.getItem(TOKEN))};
  }
  async function begin(){
    check();
    const verifier=randomHex();
    const challenge=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
    sessionStorage.setItem(VERIFIER,verifier);
    const r=await request({action:'loginBegin',challenge});
    if(!r.ok)throw new Error(r.message);
    const url=new URL(r.url);
    if(url.origin!=='https://accounts.google.com'||url.pathname!=='/o/oauth2/v2/auth')throw new Error('Endereço de autenticação inválido.');
    location.assign(url.href);
  }
  function clear(){sessionStorage.removeItem(TOKEN);sessionStorage.removeItem(VERIFIER);}
  window.EBD_AUTH=Object.freeze({initialize,begin,request,clear});
})();
