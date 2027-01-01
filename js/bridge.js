(() => {
  'use strict';
  const ORIGIN='https://ebdadvicosa.github.io', PATH='/pedidos-revistas-ebd-ad-vicosa/';
  const TOKEN='ebd-h4g.session', VERIFIER='ebd-h4g.verifier';
  const DIRECT='ebd-h4gd.pending.', TTL=600000;
  const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
  const randomHex=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
  const isToken=v=>typeof v==='string'&&/^[A-F0-9]{64}$/.test(v);
  let peer, peerOrigin, connection, channel, iframe;
  let currentToken=null,remembered=null,resumeFlight=null,authEpoch=0;
  const REMEMBER_DB='ebd-ad-vicosa-auth-v1',AUTH_SIGNAL='ebd-ad-vicosa-auth-ended';
  const pending=new Map();
  function check(){
    if(location.origin!==ORIGIN||!location.pathname.startsWith(PATH)||window.top!==window.self)
      throw new Error('Abra o aplicativo pelo endereço oficial do GitHub Pages.');
    if(!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(window.APP_CONFIG?.GAS_WEB_APP_URL||''))
      throw new Error('Endereço do Apps Script não configurado.');
  }
  // A ponte pública do Apps Script não precisa dos cookies das contas Google
  // presentes no navegador. Em Chromium, tentamos um iframe isolado primeiro.
  // O OAuth em si continua na janela principal e mantém todas as verificações.
  function attemptConnection(isolated,waitMs){
    channel=randomHex().toUpperCase();
    const nonce=channel;
    return new Promise((resolve,reject)=>{
      const frame=document.createElement('iframe');
      iframe=frame;
      let ready=false;
      function receive(e){
        if(!/^https:\/\/(?:[a-z0-9-]+-)?script\.googleusercontent\.com$/i.test(e.origin))return;
        const d=e.data;
        if(!d||d.channel!==nonce||nonce!==channel)return;
        if(d.type==='ebd:ready'&&!peer){
          peer=e.source;peerOrigin=e.origin;ready=true;clearTimeout(timeout);resolve();return;
        }
        if(!ready||e.source!==peer||e.origin!==peerOrigin||!pending.has(d.id))return;
        const item=pending.get(d.id);
        pending.delete(d.id);clearTimeout(item.timer);
        if(d.type!=='ebd:result'||typeof d.result!=='string'){item.reject(new Error('Falha de comunicação com o Apps Script.'));return;}
        try{item.resolve(JSON.parse(d.result));}catch(_){item.reject(new Error('Resposta inválida do Apps Script.'));}
      }
      const timeout=setTimeout(()=>{
        window.removeEventListener('message',receive);frame.remove();
        if(iframe===frame){iframe=null;peer=null;peerOrigin=null;}
        reject(new Error('O Apps Script não respondeu. Confira sua conexão e tente novamente.'));
      },waitMs);
      window.addEventListener('message',receive);
      if(isolated)frame.credentialless=true;
      frame.title='Conexão segura com a AD Viçosa';
      frame.setAttribute('aria-hidden','true');
      frame.tabIndex=-1;
      frame.style.cssText='position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;border:0';
      frame.referrerPolicy='no-referrer';
      frame.src=window.APP_CONFIG.GAS_WEB_APP_URL+'?bridge='+nonce;
      document.body.append(frame);
    });
  }
  function connect(){
    check();
    if(connection)return connection;
    const supportsIsolation='credentialless' in document.createElement('iframe');
    connection=(async()=>{
      if(supportsIsolation){
        try{await attemptConnection(true,12000);return;}
        catch(_){ /* Compatibilidade: tentar a ponte normal antes de enviar RPC. */ }
      }
      await attemptConnection(false,25000);
    })().catch(e=>{connection=null;throw e;});
    return connection;
  }
  async function requestRaw(data){
    await connect();
    return new Promise((resolve,reject)=>{
      const id=crypto.randomUUID();
      const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Aguarde e tente novamente. O servidor pode ainda estar processando a solicitação.'));},40000);
      pending.set(id,{resolve,reject,timer});
      try{peer.postMessage({type:'ebd:rpc',channel,id,payload:JSON.stringify({token:currentToken,data})},peerOrigin);}
      catch(e){clearTimeout(timer);pending.delete(id);reject(e);}
    });
  }
  // A chave HMAC não exportável fica no IndexedDB. O token de sessão
  // de um dispositivo confiável é mantido apenas na memória da página.
  function deviceStore(mode,operation){
    return new Promise((resolve,reject)=>{
      if(!window.indexedDB){reject(Error('Armazenamento indisponível.'));return;}
      let finished=false,db,req,tx,timer;
      function finish(ok,value){
        if(finished)return;finished=true;clearTimeout(timer);
        if(db)db.close();
        if(ok)resolve(value);else reject(value||Error('Armazenamento indisponível.'));
      }
      timer=setTimeout(()=>{try{tx?.abort();}catch(_){}finish(false,Error('Armazenamento indisponível.'));},5000);
      try{
        req=window.indexedDB.open(REMEMBER_DB,1);
        req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('device'))req.result.createObjectStore('device');};
        req.onerror=()=>finish(false,req.error);
        req.onblocked=()=>finish(false,Error('Armazenamento bloqueado.'));
        req.onsuccess=()=>{
          db=req.result;if(finished){db.close();return;}
          try{
            tx=db.transaction('device',mode);
            const store=tx.objectStore('device');let value;
            operation(store,v=>{value=v;});
            tx.oncomplete=()=>finish(true,value);
            tx.onerror=()=>finish(false,tx.error);
            tx.onabort=()=>finish(false,tx.error);
          }catch(e){finish(false,e);}
        };
      }catch(e){finish(false,e);}
    });
  }
  const readDevice=()=>deviceStore('readonly',(s,set)=>{const r=s.get('current');r.onsuccess=()=>set(r.result||null);});
  const saveDevice=rec=>deviceStore('readwrite',s=>s.add(rec,'current'));
  function deleteDevice(id){
    return deviceStore('readwrite',s=>{
      const q=s.get('current');q.onsuccess=()=>{if(q.result?.id===id)s.delete('current');};
    });
  }
  function validDevice(rec){return rec&&typeof rec.id==='string'&&/^[a-f0-9]{64}$/.test(rec.id)&&rec.key?.type==='secret'&&rec.key.extractable===false&&rec.key.algorithm?.name==='HMAC'&&rec.key.usages.includes('sign');}
  function signalEnded(id){
    try{localStorage.setItem(AUTH_SIGNAL,JSON.stringify({id,nonce:randomHex()}));}catch(_){}
  }
  window.addEventListener('storage',e=>{
    if(e.key!==AUTH_SIGNAL||!remembered)return;
    try{
      if(JSON.parse(e.newValue)?.id!==remembered.id)return;
      authEpoch++;remembered=null;currentToken=null;sessionStorage.removeItem(TOKEN);
      window.dispatchEvent(new Event('ebd-auth-ended'));
    }catch(_){}
  });
  async function enroll(){
    const id=randomHex(),secret=randomHex();
    const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    const rec={id,key};
    await saveDevice(rec);
    try{
      const r=await requestRaw({action:'rememberRegister',authDevice:id,secret});
      if(!r.ok)throw Error(r.message||'Não foi possível confiar neste dispositivo.');
      remembered=rec;sessionStorage.removeItem(TOKEN);
    }catch(e){try{await deleteDevice(id);}catch(_){}throw e;}
  }
  async function resume(){
    if(resumeFlight)return resumeFlight;
    if(!remembered)return {ok:false,code:'AUTH_REQUIRED'};
    const rec=remembered,epoch=authEpoch;
    resumeFlight=(async()=>{
      for(let attempt=0;attempt<2;attempt++){
      const c=await requestRaw({action:'rememberChallenge',authDevice:rec.id});
      if(!c.ok)return c;
      if(!isToken(c.nonce))throw Error('Desafio inválido.');
      const proof=new Uint8Array(await crypto.subtle.sign('HMAC',rec.key,new TextEncoder().encode('EBD_REMEMBER_V1|'+rec.id+'|'+c.nonce)));
      const encoded=btoa(String.fromCharCode(...proof)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
      const r=await requestRaw({action:'rememberResume',authDevice:rec.id,nonce:c.nonce,proof:encoded});
      if(epoch!==authEpoch||remembered?.id!==rec.id)return {ok:false,code:'AUTH_REQUIRED'};
      if(r.ok&&isToken(r.token)){currentToken=r.token;return {ok:true};}
      if(r.code==='REMEMBER_RETRY'&&attempt===0)continue;
      return r.ok?{ok:false,code:'AUTH_REQUIRED'}:r;
      }
    })().finally(()=>{resumeFlight=null;});
    return resumeFlight;
  }
  async function request(data){
    const epoch=authEpoch,action=data.action;
    // As chamadas de OAuth nunca retomam a conta antiga.
    if(action.startsWith('login')||action.startsWith('remember'))return requestRaw(data);
    if(action==='logout'&&remembered){
      const r=await resume();
      if(!r.ok){
        if(['AUTH_REQUIRED','ACCOUNT_REVOKED'].includes(r.code)){await clear();return {ok:true};}
        return r;
      }
    }
    const sentToken=currentToken;
    let r=await requestRaw(data);
    if(epoch!==authEpoch)return {ok:false,code:'AUTH_REQUIRED',message:'Sessão encerrada.'};
    if(action!=='logout'&&r?.code==='AUTH_REQUIRED'&&remembered){
      // Uma autorização expirada é rejeitada pelo servidor antes da operação.
      // Não repetimos operações por erro de rede ou por falha genérica.
      const renewed=currentToken!==sentToken&&currentToken?{ok:true}:await resume();
      if(!renewed.ok)return renewed;
      if(epoch!==authEpoch)return {ok:false,code:'AUTH_REQUIRED'};
      r=await requestRaw(data);
    }
    return epoch===authEpoch?r:{ok:false,code:'AUTH_REQUIRED',message:'Sessão encerrada.'};
  }
  function directStores(){const result=[sessionStorage];try{result.push(localStorage);}catch(_){}return result;}
  function cleanupDirect(){
    for(const storage of directStores()){
      try{
        for(let i=storage.length-1;i>=0;i--){
          const key=storage.key(i);if(!key||!key.startsWith(DIRECT))continue;
          let p;try{p=JSON.parse(storage.getItem(key));}catch(_){}
          if(!p||!Number.isFinite(p.created)||Date.now()-p.created>TTL||p.created>Date.now())storage.removeItem(key);
        }
      }catch(_){}
    }
  }
  function saveDirect(state,verifier,remember){
    cleanupDirect();
    const key=DIRECT+state,value=JSON.stringify({verifier,remember:remember===true,created:Date.now()});
    sessionStorage.setItem(key,value);
    try{localStorage.setItem(key,value);}catch(_){}
  }
  function takeDirect(state){
    if(!isToken(state))return null;
    const key=DIRECT+state;let result=null;
    for(const storage of directStores()){
      try{
        const raw=storage.getItem(key);storage.removeItem(key);
        const p=JSON.parse(raw);
        if(p&&/^[a-f0-9]{64}$/.test(p.verifier)&&Number.isFinite(p.created)&&Date.now()-p.created<=TTL&&p.created<=Date.now())result=result||p;
      }catch(_){}
    }
    return result;
  }
  async function initialize(){
    check();
    const direct=new URLSearchParams(window.__ebdOAuthQuery||location.search||'');
    delete window.__ebdOAuthQuery;
    if(direct.has('code')||direct.has('state')||direct.has('error')){
      history.replaceState(null,'',location.pathname);
      const state=direct.get('state'),pendingLogin=takeDirect(state);
      currentToken=null;sessionStorage.removeItem(TOKEN);
      if(direct.has('error'))return {ok:false,message:'Entrada cancelada ou não autorizada. Tente novamente.'};
      if(!pendingLogin||!direct.get('code')||direct.getAll('state').length!==1||direct.getAll('code').length!==1)return {ok:false,message:'Entrada expirada. Inicie novamente pelo aplicativo.'};
      const r=await request({action:'loginCompleteDirect',state,code:direct.get('code'),verifier:pendingLogin.verifier});
      if(!r.ok||!isToken(r.token))return {ok:false,message:r.message||'Não foi possível entrar.'};
      currentToken=r.token;
      if(pendingLogin.remember){
        try{await enroll();return {ok:true};}
        catch(_){sessionStorage.setItem(TOKEN,r.token);return {ok:true,warning:'Não foi possível manter o acesso neste dispositivo. A sessão ficará ativa apenas nesta aba.'};}
      }
      sessionStorage.setItem(TOKEN,r.token);
      return {ok:true};
    }
    cleanupDirect();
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
      currentToken=r.token;sessionStorage.setItem(TOKEN,r.token);
      return {ok:true};
    }
    // Sessões anteriores são aceitas enquanto válidas; a autorização durável
    // só é criada num novo login Google com a opção marcada.
    currentToken=sessionStorage.getItem(TOKEN);
    if(isToken(currentToken))return {ok:true};
    try{
      const rec=await readDevice();
      if(validDevice(rec)){
        remembered=rec;sessionStorage.removeItem(TOKEN);
        const r=await resume();
        if(r.ok)return r;
        if(['AUTH_REQUIRED','ACCOUNT_REVOKED'].includes(r.code)){await clear();return {ok:false,message:r.message};}
        throw Error(r.message||'Não foi possível restaurar a sessão. Tente novamente.');
      }
    }catch(e){
      if(remembered)throw e; // falha de rede não apaga a autorização.
    }
    currentToken=sessionStorage.getItem(TOKEN);
    return {ok:isToken(currentToken)};
  }
  async function begin(remember=false){
    check();
    const verifier=randomHex();
    const challenge=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
    const r=await request({action:'loginBeginDirect',challenge});
    if(!r.ok)throw new Error(r.message);
    const url=new URL(r.url);
    if(url.origin!=='https://accounts.google.com'||url.pathname!=='/o/oauth2/v2/auth')throw new Error('Endereço de autenticação inválido.');
    const state=url.searchParams.get('state');
    if(!isToken(state)||url.searchParams.get('redirect_uri')!==ORIGIN+PATH)throw new Error('Retorno Google não configurado corretamente.');
    saveDirect(state,verifier,remember);
    location.assign(url.href);
  }
  async function clear(){const rec=remembered;authEpoch++;remembered=null;currentToken=null;sessionStorage.removeItem(TOKEN);sessionStorage.removeItem(VERIFIER);for(const storage of directStores()){try{for(let i=storage.length-1;i>=0;i--){const k=storage.key(i);if(k&&k.startsWith(DIRECT))storage.removeItem(k);}}catch(_){}}
    if(rec){try{await deleteDevice(rec.id);}catch(_){}signalEnded(rec.id);}
  }
  window.EBD_AUTH=Object.freeze({initialize,begin,request,clear});
})();
