(() => {
  'use strict';

  const TESOURARIA_WHATSAPP = '5531988636425';
  const isAdmin = () => state.boot?.usuario?.perfil === 'TESOUREIRO';
  const isApproved = () => ['TESOUREIRO','RESPONSAVEL'].includes(state.boot?.usuario?.perfil);

  const state = {
    boot: null,
    quantities: {},
    currentStep: 1,
    existingOrder: null,
    editProtocol: '',
    unitHasExistingOrder: false,
    isSubmitting: false,
    lastSubmittedOrder: null,
    admin: {
      dashboard: null,
      filter: 'all',
      periodoSelecionado: '',
      returnView: 'appView',
      currentOrder: null,
      isBusy: false,
      pricesDirty: false
    }
  };

  const el = id => document.getElementById(id);
  const $all = selector => Array.from(document.querySelectorAll(selector));

  let busyDepth = 0;
  let busyTimer = null;

  document.addEventListener('DOMContentLoaded', () => { initSplash(); init(); });

  async function init() {
    bindEvents();
    notifCaptureLink();
    registerServiceWorker();

    const url = getApiUrl();
    if (!url) {
      showOnly('setupView');
      return;
    }

    try {
      const auth = await EBD_AUTH.initialize();
      if (!auth.ok) {showLogin(auth.message);return;}
      if(auth.warning)toast(auth.warning,true);
      const boot = await apiRead('bootstrap');
      if (!boot || boot.ok !== true) {
        if (['AUTH_REQUIRED','FORBIDDEN'].includes(boot?.code)) {showLogin(boot?.code==='FORBIDDEN'?boot.message:'');return;}
        throw new Error(boot?.message || 'Não foi possível carregar o sistema.');
      }
      if (boot.versao !== '2.1' || boot.revisao !== '2.2') throw new Error('Aguarde a atualização do Apps Script para a H4.2.');
      state.boot = boot;
      state.quantities = {};
      renderIdentity();
      if(!isApproved()){renderRegistration();await notifFollowLink();return;}
      renderBoot();
      if (isAdmin()) await openAdmin();
      await notifFollowLink();
    } catch (error) {
      console.error(error);
      showOnly('setupView');
      el('setupView').querySelector('h1').textContent = 'Não foi possível conectar';
      el('setupView').querySelector('p').textContent = error.message || 'Tente novamente em alguns instantes.';
    }
  }


  function initSplash() {
    const splash = el('splashScreen');
    if (!splash) return;

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const minimumTime = reduceMotion ? 300 : 1650;
    const startedAt = performance.now();

    const dismiss = () => {
      const elapsed = performance.now() - startedAt;
      const wait = Math.max(0, minimumTime - elapsed);
      window.setTimeout(() => {
        document.body.classList.remove('splash-active');
        splash.classList.add('splash-leaving');
        window.setTimeout(() => splash.remove(), reduceMotion ? 100 : 650);
      }, wait);
    };

    if (document.readyState === 'complete') dismiss();
    else window.addEventListener('load', dismiss, { once: true });

    // Segurança: nunca mantenha a tela de abertura presa por falha de rede.
    window.setTimeout(dismiss, reduceMotion ? 600 : 2600);
  }

  // V1.3 — Central de notificações autenticada.
  // V1.4 — ativação voluntária, independente por navegador/dispositivo.
  const PUSH_VAPID='BEc93di9KU0sR3PrDab3ovfSh1LmljTToeIrNCa24NK7-wXil0E-oQ1QGX1G9BxC4IXUh_cL_REhVcSqrNruQJA';
  const PUSH_DEVICE_KEY='ebd-push-device-v1';
  let pushActive=false,pushBusy=false,pushEpoch=0,pushSdk=null,pushListener=null;
  function pushDevice(create=false){
    try{
      let id=localStorage.getItem(PUSH_DEVICE_KEY);
      if(!/^[a-f0-9]{64}$/.test(id||'')){
        if(!create)return '';
        id=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');
        localStorage.setItem(PUSH_DEVICE_KEY,id);
      }return id;
    }catch(_){return '';}
  }
  function pushSupported(){return window.isSecureContext&&'Notification' in window&&'serviceWorker' in navigator&&'PushManager' in window;}
  function pushStatusText(s){el('pushStatus').textContent=s;}
  function pushDraw(){
    el('pushEnable').hidden=pushActive;
    el('pushDisable').hidden=!pushActive;
    el('pushTest').hidden=!pushActive;
    for(const id of ['pushEnable','pushDisable','pushTest'])el(id).disabled=pushBusy;
  }
  function pushReset(){
    pushEpoch++;pushActive=false;pushBusy=false;el('pushPanel').hidden=true;
    if(pushListener){pushListener();pushListener=null;}pushStatusText('');pushDraw();
  }
  async function pushInit(){
    pushReset();
    if(!state.boot?.push||!state.boot?.usuario)return;
    const eligible=['TESOUREIRO','RESPONSAVEL','PENDENTE','REJEITADO'].includes(state.boot.usuario.perfil);
    const id=pushDevice();
    // Mesmo cadastro novo não recebe avisos de uma conta anterior neste navegador.
    if(!eligible&&!id)return;
    const epoch=pushEpoch;
    if(eligible)el('pushPanel').hidden=false;
    if(!pushSupported()){
      pushStatusText('Este navegador não permite avisos push. No iPhone, instale o app na tela inicial antes de ativar.');
      el('pushEnable').disabled=true;
    }
    if(!id){if(eligible&&pushSupported())pushStatusText('Avisos ainda não ativados neste dispositivo.');return;}
    pushBusy=true;pushDraw();
    try{
      const r=await apiRequest({action:'pushStatus',deviceId:id});
      if(epoch!==pushEpoch)return;
      if(!r.ok)throw Error();
      pushActive=r.ativo===true;
      if(pushActive&&(!pushSupported()||Notification.permission!=='granted')){
        const d=await apiRequest({action:'pushDesativar',deviceId:id});
        if(epoch!==pushEpoch)return;
        if(!d.ok)throw Error();pushActive=false;
      }
      if(pushActive){
        pushStatusText('Avisos ativados neste dispositivo.');
        try{
          const m=await pushMessaging();
          if(epoch!==pushEpoch)return;
          const token=await m.api.getToken(m.messaging,{vapidKey:PUSH_VAPID,serviceWorkerRegistration:m.reg});
          if(epoch!==pushEpoch)return;
          if(token&&state.boot.usuario.perfil!=='REJEITADO'){
            const result=await apiRequest({action:'pushRegistrar',deviceId:id,pushToken:token});
            if(epoch!==pushEpoch)return;if(!result.ok)throw Error();
          }
        }catch(_){if(epoch===pushEpoch)pushStatusText('Avisos cadastrados. Não foi possível verificar a conexão agora.');}
      }else if(eligible&&pushSupported())pushStatusText(Notification.permission==='denied'?'Avisos bloqueados nas configurações do navegador.':'Avisos ainda não ativados neste dispositivo.');
    }catch(_){if(epoch===pushEpoch)pushStatusText('Não foi possível consultar os avisos deste dispositivo.');}
    finally{if(epoch===pushEpoch){pushBusy=false;pushDraw();if(!pushSupported()||state.boot?.usuario?.perfil==='REJEITADO'&&!pushActive)el('pushEnable').disabled=true;}}
  }
  function pushTimeout(p,ms=15000){return Promise.race([p,new Promise((_,reject)=>setTimeout(()=>reject(Error('Timeout')),ms))]);}
  async function pushMessaging(){
    const reg=await pushTimeout(navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}));
    try{await pushTimeout(reg.update(),8000);}catch(_){}
    await pushTimeout(navigator.serviceWorker.ready);
    if(reg.installing||reg.waiting){
      const w=reg.installing||reg.waiting;
      if(w.state!=='activated')await pushTimeout(new Promise(resolve=>w.addEventListener('statechange',()=>{if(w.state==='activated'||w.state==='redundant')resolve();})));
    }
    const worker=reg.active;
    if(!worker)throw Error('Worker');
    const ready=await pushTimeout(new Promise(resolve=>{const channel=new MessageChannel();channel.port1.onmessage=e=>{channel.port1.close();resolve(e.data===true);};worker.postMessage('EBD_PUSH_READY',[channel.port2]);}),5000);
    if(!ready)throw Error('Worker FCM');
    if(!pushSdk){
      const [app,api]=await pushTimeout(Promise.all([import('https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js'),import('https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging.js')]));
      if(!await api.isSupported())throw Error('Unsupported');
      const firebaseApp=app.getApps().find(a=>a.name==='[DEFAULT]')||app.initializeApp(window.EBD_PUSH_CONFIG);
      pushSdk={api,messaging:api.getMessaging(firebaseApp)};
    }
    if(!pushListener)pushListener=pushSdk.api.onMessage(pushSdk.messaging,()=>{if(state.boot?.usuario){toast('Nova notificação da EBD.');void notifRefresh();if(!el('historyView').classList.contains('hidden'))void loadHistory();}});
    return {...pushSdk,reg};
  }
  async function pushEnable(){
    if(pushBusy||!pushSupported()||!state.boot?.push)return;
    const id=pushDevice(true),epoch=pushEpoch;
    if(!id){pushStatusText('Não foi possível identificar este navegador.');return;}
    pushBusy=true;pushDraw();
    try{
      // O pedido de permissão ocorre no gesto do usuário, antes de chamadas de rede.
      const permission=await Notification.requestPermission();
      if(epoch!==pushEpoch)return;
      if(permission!=='granted'){pushStatusText('Permissão não concedida. Você pode alterar isso nas configurações do navegador.');return;}
      const m=await pushMessaging();if(epoch!==pushEpoch)return;
      const token=await m.api.getToken(m.messaging,{vapidKey:PUSH_VAPID,serviceWorkerRegistration:m.reg});
      if(epoch!==pushEpoch)return;
      if(!token)throw Error();
      const r=await apiRequest({action:'pushRegistrar',deviceId:id,pushToken:token});
      if(epoch!==pushEpoch)return;if(!r.ok){pushStatusText(r.message);return;}
      pushActive=true;pushStatusText('Avisos ativados neste dispositivo. Você pode enviar um teste.');
    }catch(_){if(epoch===pushEpoch)pushStatusText('Não foi possível ativar. Use um navegador compatível; no iPhone, instale o app na tela inicial. Tente novamente.');}
    finally{if(epoch===pushEpoch){pushBusy=false;pushDraw();}}
  }
  async function pushDeleteLocal(){
    try{if(pushSdk)await pushTimeout(pushSdk.api.deleteToken(pushSdk.messaging),3000);}
    catch(_){/* O servidor revoga a associação independentemente do navegador. */}
  }
  async function pushDisable(){
    if(pushBusy)return;const epoch=pushEpoch;pushBusy=true;pushDraw();
    try{
      const r=await apiRequest({action:'pushDesativar',deviceId:pushDevice()});
      if(epoch!==pushEpoch)return;if(!r.ok){pushStatusText(r.message);return;}
      pushActive=false;await pushDeleteLocal();if(epoch===pushEpoch)pushStatusText('Avisos desativados neste dispositivo.');
    }catch(_){if(epoch===pushEpoch)pushStatusText('Não foi possível desativar. Tente novamente.');}
    finally{if(epoch===pushEpoch){pushBusy=false;pushDraw();}}
  }
  async function pushTest(){
    if(pushBusy||!pushActive)return;const epoch=pushEpoch;pushBusy=true;pushDraw();
    try{
      const r=await apiRequest({action:'pushTeste',deviceId:pushDevice()});
      if(epoch!==pushEpoch)return;pushStatusText(r.ok?'Teste aceito pelo Firebase. Verifique os avisos no dispositivo.':r.message);
    }catch(_){if(epoch===pushEpoch)pushStatusText('Não foi possível enviar o teste.');}
    finally{if(epoch===pushEpoch){pushBusy=false;pushDraw();}}
  }

  let notifItems=[],notifBusy=false,notifTimer=null,notifEpoch=0;
  let notifNavigating=false,notifLinkPending='',notifInitialReady=false;
  let notifUnreadIds=new Set(),notifUnreadCount=0;
  function notifDrawCount(n,items){
    const btn=el('notificationBtn'),label=btn.querySelector('.notification-button-label');
    const ids=new Set(items.filter(item=>!item.lida).map(item=>item.id));
    const fresh=n>0&&(n>notifUnreadCount||[...ids].some(id=>!notifUnreadIds.has(id)));
    el('notificationCount').textContent=n?(n>99?'99+':String(n)):'';
    btn.classList.toggle('has-unread',n>0);
    label.textContent=n?'Novas notificações':'Notificações';
    btn.setAttribute('aria-label',n?'Notificações: '+n+' não lidas':'Notificações');
    if(fresh){
      btn.classList.remove('notification-arrived');
      void btn.offsetWidth;
      btn.classList.add('notification-arrived');
      el('notificationAnnouncement').textContent=n===1?'Você tem uma notificação não lida.':'Você tem '+n+' notificações não lidas.';
    }else if(!n){btn.classList.remove('notification-arrived');el('notificationAnnouncement').textContent='';}
    notifUnreadIds=ids;notifUnreadCount=n;
  }
  function notifStop(){
    pushReset();
    notifEpoch++;notifSendPending=null;clearInterval(notifTimer);notifTimer=null;notifItems=[];notifBusy=false;
    el('notificationBtn').hidden=true;notifDrawCount(0,[]);
    el('notificationList').replaceChildren();el('notificationForm').reset();el('notificationSend').disabled=false;el('notificationStatus').textContent='';
    if(el('notificationDialog').open)el('notificationDialog').close();
  }
  function notifStart(){
    notifStop();
    if(!state.boot?.notificacoes)return;
    el('notificationBtn').hidden=false;
    el('notificationCompose').hidden=!isAdmin();
    const sel=el('notificationUnit');sel.replaceChildren(new Option('Selecione a congregação',''));
    if(isAdmin())for(const u of state.boot.unidades)sel.add(new Option(u.nome,u.id));
    notifAudience();
    void notifRefresh();
    void pushInit();
    notifTimer=setInterval(()=>{if(!document.hidden)void notifRefresh();},90000);
  }
  function notifAudience(){
    const unit=el('notificationAudience').value==='UNIDADE';
    el('notificationUnitLabel').hidden=!unit;el('notificationUnit').required=unit;
  }
  function notifStatus(s){el('notificationStatus').textContent=s;}
  function notifRender(r){
    notifItems=r.notificacoes||[];
    const n=Math.max(0,Math.floor(Number(r.naoLidas)||0));
    notifDrawCount(n,notifItems);
    el('notificationMarkAll').disabled=n===0;
    const list=el('notificationList');list.replaceChildren();
    if(!notifItems.length){const p=document.createElement('p');p.className='muted';p.textContent='Nenhuma notificação por enquanto.';list.append(p);return;}
    for(const item of notifItems){
      const article=document.createElement('article');article.className='notification-item'+(item.lida?'':' is-unread');
      const title=document.createElement('strong');title.textContent=item.titulo;
      const time=document.createElement('small');time.textContent=formatDateTime(item.data);
      const message=document.createElement('p');message.textContent=item.mensagem;
      article.dataset.notificationId=item.id;
      const link=document.createElement('button');link.type='button';link.className='notification-open';
      link.append(title,time,message);
      const action=document.createElement('span');action.className='notification-open-label';action.textContent=item.tipo==='comunicado'?'Ler comunicado':'Abrir notificação';
      const arrow=document.createElement('span');arrow.className='notification-open-arrow';arrow.setAttribute('aria-hidden','true');arrow.textContent='→';action.append(arrow);
      link.append(action);link.onclick=()=>void notifOpen(item);
      article.append(link);
      if(!item.lida){const b=document.createElement('button');b.type='button';b.className='btn secondary compact';b.textContent='Marcar como lida';b.onclick=()=>notifMark([item.id]);article.append(b);}
      list.append(article);
    }
  }
  async function notifRefresh(){
    if(notifBusy||!state.boot?.notificacoes)return;
    const epoch=notifEpoch;notifBusy=true;
    try{const r=await apiRead('notificacoesListar');if(epoch!==notifEpoch)return;if(!r.ok)throw Error(r.message);notifRender(r);notifStatus('');}
    catch(e){if(epoch===notifEpoch)notifStatus(e.message||'Não foi possível atualizar.');}
    finally{if(epoch===notifEpoch)notifBusy=false;}
  }
  async function notifMark(ids){
    if(notifBusy||!ids.length)return;
    const epoch=notifEpoch;notifBusy=true;
    try{const r=await apiRequest({action:'notificacoesLer',requestId:createRequestId(),ids});if(epoch!==notifEpoch)return;if(!r.ok)throw Error(r.message);notifRender(r);notifStatus('');}
    catch(e){if(epoch===notifEpoch){notifStatus(e.message||'Não foi possível marcar como lida.');if(!el('notificationDialog').open)toast('Não foi possível marcar a notificação como lida. Tente novamente na central.',true);}}
    finally{if(epoch===notifEpoch)notifBusy=false;}
  }
  // O link externo contém somente um ID opaco. O destino sempre vem do feed autenticado.
  const NOTIF_LINK_KEY='ebd-notification-link-v142';
  function notifCaptureLink(){
    const m=location.hash.match(/^#notificacao=(central|[a-f0-9]{64})$/);
    if(!m)return;
    notifQueueLink(m[1]);
    history.replaceState(null,'',location.pathname+location.search);
  }
  function notifQueueLink(id){
    if(!/^(central|[a-f0-9]{64})$/.test(id))return;
    notifLinkPending=id;try{sessionStorage.setItem(NOTIF_LINK_KEY,id);}catch(_){}
  }
  function notifTakeLink(){
    let id=notifLinkPending;
    try{id=id||sessionStorage.getItem(NOTIF_LINK_KEY)||'';sessionStorage.removeItem(NOTIF_LINK_KEY);}catch(_){}
    notifLinkPending='';return /^(central|[a-f0-9]{64})$/.test(id)?id:'';
  }
  function notifShow(){
    const dialog=el('notificationDialog');if(!dialog.open)dialog.showModal();
  }
  function notifHighlight(node){
    if(!node)return false;
    document.querySelectorAll('.notification-target').forEach(x=>x.classList.remove('notification-target'));
    node.classList.add('notification-target');node.scrollIntoView({block:'center',behavior:'smooth'});return true;
  }
  function notifShowItem(item){
    notifShow();
    notifHighlight([...el('notificationList').children].find(x=>x.dataset.notificationId===item.id));
  }
  async function notifFollowLink(){
    notifInitialReady=true;
    if(!state.boot?.notificacoes||notifNavigating)return;
    const id=notifTakeLink();if(!id)return;
    // Aguarda a consulta inicial; nunca usa o ID do link como autorização.
    for(let i=0;notifBusy&&i<100;i++)await sleep(100);
    await notifRefresh();
    if(!state.boot?.notificacoes)return;
    const item=notifItems.find(x=>x.id===id);
    if(!item){notifShow();if(id!=='central')notifStatus('O aviso não está mais disponível nesta conta.');return;}
    await notifOpen(item);
  }
  async function notifOpen(item){
    if(notifNavigating||!state.boot?.notificacoes)return;
    const epoch=notifEpoch;
    notifNavigating=true;
    try{
      const d=item.destino||{tela:'central'};
      const navigates=d.tela!=='central';
      if(navigates&&(state.isSubmitting||state.admin.isBusy)){notifShowItem(item);notifStatus('Aguarde a operação atual e tente novamente.');return;}
      if(navigates&&state.admin.pricesDirty&&!window.confirm('Existem preços não salvos. Deseja abrir a notificação mesmo assim?'))return;
      if(navigates&&!el('appView').classList.contains('hidden')&&hasPublicDraft()&&!state.lastSubmittedOrder&&!window.confirm('Há um pedido em preenchimento. Deseja abrir a notificação?'))return;
      if(navigates&&state.admin.pricesDirty)state.admin.pricesDirty=false;
      let opened=false;
      if(navigates){
        closeAdminOrderModal();
        if(el('notificationDialog').open)el('notificationDialog').close();
        if(d.tela==='usuarios'&&isAdmin()){
          const loaded=await openUsers();
          if(epoch!==notifEpoch)return;
          if(!loaded)throw Error('Não foi possível carregar os cadastros.');
          const cards=[...el('accessRequests').children];
          const exact=cards.find(x=>x.dataset.requestEmail===d.email&&x.dataset.requestUnit===d.unidadeId);
          opened=notifHighlight(exact)||notifHighlight(el('accessRequests'));
        }else if((d.tela==='pedidoAdmin'||d.tela==='pendentes')&&isAdmin()){
          const ano=Number(d.ano),tri=Number(d.trimestre);
          if(Number.isInteger(ano)&&ano>=2000&&ano<=9999&&[1,2,3,4].includes(tri)){
            state.admin.periodoSelecionado=ano+'-'+tri;
            await openAdmin();
            if(epoch!==notifEpoch)return;
            if(state.admin.dashboard?.periodo?.ano===ano&&state.admin.dashboard?.periodo?.trimestre===tri){
              document.querySelector('[data-premium-target="pedidos"]')?.click();
              if(d.tela==='pedidoAdmin'&&state.boot.unidades.some(u=>u.id===d.unidadeId)){
                await openAdminOrder(d.unidadeId);opened=!!state.admin.currentOrder;
              }else if(d.tela==='pendentes'){opened=notifHighlight(el('adminPendingList'));}
            }
          }
        }else if(d.tela==='meuPedido'&&state.boot.usuario.perfil==='RESPONSAVEL'&&d.unidadeId===state.boot.usuario.unidadeId){
          opened=await openHistory(d);
        }else if(d.tela==='cadastro'||(d.tela==='fazerPedido'&&state.boot.usuario.perfil==='RESPONSAVEL')){
          const boot=await apiRead('bootstrap');if(epoch!==notifEpoch)return;
          if(!boot?.ok)throw Error(boot?.message||'Não foi possível atualizar o acesso.');
          state.boot=boot;
          if(isApproved()){
            if(d.tela==='fazerPedido'&&(Number(d.ano)!==boot.configuracao.ano||Number(d.trimestre)!==boot.configuracao.trimestre)){
              await openHistory();opened=true;
            }else{renderBoot();showOnly(boot.configuracao.pedidosAbertos?'appView':'closedView');opened=true;}
            el('accountRole').textContent=isAdmin()?'Tesoureiro':boot.unidades[0]?.nome||'Responsável';
            el('historyBtn').classList.remove('hidden');
          }else{renderRegistration();opened=true;}
        }
      }
      if(epoch!==notifEpoch)return;
      if(!opened)notifShowItem(item);
      for(let i=0;notifBusy&&i<100;i++)await sleep(100);
      if(epoch!==notifEpoch)return;
      if(!item.lida)await notifMark([item.id]);
      if(epoch!==notifEpoch)return;
      if(!opened){notifShowItem(item);if(navigates)notifStatus('O registro não está mais disponível. O aviso permanece na central.');}
    }catch(e){if(epoch===notifEpoch){notifShowItem(item);notifStatus(e.message||'Não foi possível abrir este aviso.');}}
    finally{
      notifNavigating=false;
      if(notifLinkPending)void notifFollowLink();
    }
  }
  let notifSendPending=null;
  async function notifSend(e){
    e.preventDefault();if(!isAdmin()||notifBusy)return;
    const sel=el('notificationAudience'),unit=el('notificationUnit');
    const q={action:'adminComunicado',publico:sel.value,unidadeId:unit.value,titulo:el('notificationTitle').value.trim(),mensagem:el('notificationMessage').value.trim()};
    const target=sel.value==='UNIDADE'?unit.options[unit.selectedIndex]?.text:sel.options[sel.selectedIndex]?.text;
    if(!window.confirm('Enviar este comunicado para: '+target+'?'))return;
    const fingerprint=JSON.stringify(q);if(!notifSendPending||notifSendPending.fingerprint!==fingerprint)notifSendPending={fingerprint,id:createRequestId()};
    const epoch=notifEpoch;notifBusy=true;el('notificationSend').disabled=true;
    try{
      const r=await apiRequest({...q,requestId:notifSendPending.id});if(epoch!==notifEpoch)return;
      if(!r.ok)throw Error(r.message);
      notifSendPending=null;el('notificationForm').reset();notifAudience();
      const msg='Comunicado enviado a '+r.enviados+' responsável(is).';toast(msg);notifStatus(msg);
    }catch(e){if(epoch===notifEpoch)notifStatus(e.message||'Não foi possível enviar.');}
    finally{if(epoch===notifEpoch){notifBusy=false;el('notificationSend').disabled=false;}}
    if(epoch===notifEpoch&&notifSendPending===null)void notifRefresh();
  }
  function notifBind(){
    window.addEventListener('hashchange',()=>{notifCaptureLink();if(notifInitialReady)void notifFollowLink();});
    navigator.serviceWorker?.addEventListener('message',e=>{
      if(e.source!==navigator.serviceWorker.controller||e.data?.type!=='EBD_NOTIFICATION_CLICK'||typeof e.data.id!=='string'||!/^(central|[a-f0-9]{64})$/.test(e.data.id))return;
      notifQueueLink(e.data.id);e.ports[0]?.postMessage(true);
      if(notifInitialReady)void notifFollowLink();
    });
    el('pushEnable').addEventListener('click',pushEnable);
    el('pushDisable').addEventListener('click',pushDisable);
    el('pushTest').addEventListener('click',pushTest);
    el('notificationBtn').addEventListener('click',()=>{el('notificationDialog').showModal();void notifRefresh();});
    el('notificationClose').addEventListener('click',()=>el('notificationDialog').close());
    el('notificationRefresh').addEventListener('click',notifRefresh);
    el('notificationMarkAll').addEventListener('click',()=>notifMark(notifItems.filter(x=>!x.lida).map(x=>x.id)));
    el('notificationAudience').addEventListener('change',notifAudience);
    el('notificationForm').addEventListener('submit',notifSend);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)void notifRefresh();});
  }

  function getApiUrl(){return window.APP_CONFIG?.GAS_WEB_APP_URL;}
  function showLogin(message=''){
    pendingPaymentRequests.clear();el('historyList').replaceChildren();
    state.boot=null; state.lastSubmittedOrder=null;state.existingOrder=null;state.admin.dashboard=null;
    notifStop();
    closeAdminOrderModal();
    el('accountBar').classList.add('hidden');
    el('adminAccessBtn').classList.add('hidden');
    const status=new URLSearchParams(location.search).get('login');
    el('loginMessage').textContent=message||(status==='nao_autorizado'?'Conta não autorizada. Solicite o cadastro à tesouraria.':status==='falhou'?'Não foi possível entrar. Tente novamente.':'Use sua conta Google. No primeiro acesso, solicite o vínculo com a congregação.');
    showOnly('loginView');
  }
  function renderIdentity(){
    const u=state.boot.usuario;
    el('accountBar').classList.remove('hidden');
    el('accountEmail').textContent=u.email;
    el('accountRole').textContent=isAdmin()?'Tesoureiro':isApproved()?(state.boot.unidades[0]?.nome||'Responsável'):'Cadastro de responsável';
    el('historyBtn').classList.toggle('hidden',!isApproved());
    el('adminAccessBtn').classList.toggle('hidden',!isAdmin());
    notifStart();
  }
  function applyUnit(){
    if(state.boot?.usuario?.perfil==='RESPONSAVEL'){
      el('unitSelect').value=state.boot.usuario.unidadeId;el('unitSelect').disabled=true;
    }
  }
  function fillProfile(){
    if(state.boot?.usuario?.perfil!=='RESPONSAVEL')return;
    el('responsibleInput').value=state.boot.usuario.nome||'';
    el('phoneInput').value=formatPhone(state.boot.usuario.telefone||'');
  }
  function draftKey(){return 'ebd-h42.draft:'+state.boot?.usuario?.email;}
  function draftRead(){
    try{
      const d=JSON.parse(sessionStorage.getItem(draftKey())||'null'),u=state.boot.usuario,p=state.boot.configuracao;
      return d&&d.ano===p.ano&&d.trimestre===p.trimestre&&d.unidade===u.unidadeId?d.quantidades||{}:{};
    }catch(_){return {};}
  }
  function draftStore(quantidades){
    const p=state.boot.configuracao,u=state.boot.usuario;
    try{sessionStorage.setItem(draftKey(),JSON.stringify({ano:p.ano,trimestre:p.trimestre,unidade:u.unidadeId,quantidades}));}catch(_){}
  }
  function draftClear(){try{if(state.boot?.usuario?.email)sessionStorage.removeItem(draftKey());}catch(_){}}
  function renderRegistration(){
    const u=state.boot.usuario;
    if(u.perfil==='CADASTRO'){
      el('registrationEmail').value=u.email;
      el('registrationName').value=u.nome||'';
      el('registrationExample').textContent='Exemplo: ARAPONGA'+state.boot.configuracao.ano+'. Informe sua própria congregação.';
      el('registrationError').textContent='';
      showOnly('registrationView');return;
    }
    const pending=u.perfil==='PENDENTE',name=state.boot.unidades[0]?.nome||'congregação solicitada';
    el('pendingAccessTitle').textContent=pending?'Aguardando aprovação':'Acesso não aprovado';
    el('pendingAccessMessage').textContent=pending?'Sua solicitação para '+name+' foi recebida. A tesouraria irá conferir seu cadastro.':'Sua solicitação não foi aprovada. Entre em contato com a tesouraria para orientação.';
    el('pendingDraft').classList.toggle('hidden',!pending);
    showOnly('pendingAccessView');
    if(pending)renderDraftCatalog();
  }
  async function submitRegistration(e){
    e.preventDefault();const b=el('registrationSubmit');b.disabled=true;el('registrationError').textContent='';
    try{
      const r=await apiRequest({action:'solicitarAcesso',requestId:createRequestId(),nome:el('registrationName').value,telefone:el('registrationPhone').value,codigo:el('registrationCode').value});
      if(!r.ok)throw new Error(r.message);
      location.reload();
    }catch(e){el('registrationError').textContent=e.message||'Não foi possível solicitar acesso.';}
    finally{b.disabled=false;}
  }
  function renderDraftCatalog(){
    const t=el('draftCatalog'),products=state.boot.produtos||[],quantities=draftRead();t.replaceChildren();
    const update=()=>{const total=products.reduce((n,p)=>n+(Number(quantities[p.id])||0),0);el('draftTotal').textContent=total+' exemplar(es) no rascunho';draftStore(quantities);};
    for(const p of products){
      const row=document.createElement('label');row.className='h42-draft-row';
      const name=document.createElement('span');name.textContent=p.nome;
      const price=document.createElement('small');price.textContent=typeof p.valorUnitario==='number'?formatCurrency(p.valorUnitario):'Preço pendente';name.append(price);
      const input=document.createElement('input');input.type='number';input.min='0';input.max='9999';input.step='1';input.inputMode='numeric';input.setAttribute('aria-label','Quantidade de '+p.nome);input.value=String(Math.max(0,Math.min(9999,parseInt(quantities[p.id],10)||0)));
      input.addEventListener('input',()=>{quantities[p.id]=Math.max(0,Math.min(9999,parseInt(input.value,10)||0));update();});
      input.addEventListener('change',()=>{input.value=String(quantities[p.id]||0);});
      row.append(name,input);t.append(row);
    }update();
  }
  async function apiRequest(data){
    const result=await EBD_AUTH.request(data);
    if(['AUTH_REQUIRED','ACCOUNT_REVOKED'].includes(result?.code)){
      await EBD_AUTH.clear();showLogin(result.message);
    }else if(result?.code==='FORBIDDEN'&&data.action==='bootstrap'){await EBD_AUTH.clear();showLogin(result.message);}
    if(result?.ok&&['salvarPedido','adminRegistrarRecebimento','adminEstornarRecebimento','adminConferirPedido','adminMarcarComprovanteEnviado','adminAlterarPedidos','adminDecidirAcesso'].includes(data.action)&&state.boot?.notificacoes)window.setTimeout(()=>void notifRefresh(),400);
    return result;
  }
  async function logout(){
    try{const r=await apiRequest({action:'logout',deviceId:pushDevice()});if(!r.ok)throw new Error(r.message);await pushDeleteLocal();draftClear();await EBD_AUTH.clear();location.replace(location.pathname);}
    catch(e){toast('Não foi possível encerrar a sessão. Tente novamente.',true);}
  }
  function bindEvents() {
    notifBind();
    window.addEventListener('ebd-auth-ended',()=>showLogin('Sessão encerrada neste dispositivo.'));
    el('registrationForm').addEventListener('submit',submitRegistration);
    el('registrationPhone').addEventListener('input',e=>{e.target.value=formatPhone(e.target.value);});
    el('refreshAccessBtn').addEventListener('click',()=>location.reload());
    el('shareGeneralLink').addEventListener('click',()=>{window.open('https://wa.me/?text='+encodeURIComponent('Paz do Senhor! Acesse os pedidos de revistas da EBD AD Viçosa: '+location.origin+location.pathname+' . Entre com Google e informe o código da sua congregação no primeiro acesso.'),'_blank','noopener,noreferrer');});
    el('googleLoginBtn').addEventListener('click',async()=>{
      const b=el('googleLoginBtn'),message=el('loginMessage'),original=b.innerHTML;
      if(b.disabled)return;
      b.disabled=true;
      b.textContent='Conectando ao Google...';
      message.textContent='Aguarde a conexão segura. A seleção da conta Google será aberta em seguida.';
      try{await EBD_AUTH.begin(el('rememberDevice').checked);}
      catch(e){message.textContent=e.message||'Não foi possível conectar. Tente novamente.';b.disabled=false;b.innerHTML=original;}
    });
    el('goProductsBtn').addEventListener('click', continueFromIdentification);

    el('goReviewBtn').addEventListener('click', () => {
      if (getTotal() <= 0) {
        toast('Informe pelo menos uma quantidade antes de continuar.', true);
        return;
      }
      renderReview();
      goToStep(3);
    });

    el('submitBtn').addEventListener('click', submitOrder);
    el('sharePdfBtn').addEventListener('click', shareLastOrderPdf);
    el('copyProtocolBtn').addEventListener('click', async () => {
      const value = state.lastSubmittedOrder?.protocolo;
      if (!value) return;
      try { await copyText(value); toast('Protocolo copiado.'); }
      catch (_) { toast('Não foi possível copiar. Selecione o protocolo e copie manualmente.', true); }
    });
    el('downloadReceiptBtn').addEventListener('click', downloadReceipt);
    el('whatsappOrderLink').addEventListener('click', event => {
      if (!state.lastSubmittedOrder) event.preventDefault();
    });
    el('newOrderBtn').addEventListener('click', () => returnToHome({ skipConfirm: true }));
    el('homeLogoBtn').addEventListener('click', returnToHome);
    $all('[data-home]').forEach(button => button.addEventListener('click', returnToHome));
    el('openEditOrderBtn').addEventListener('click', openHistory);
    el('cancelEditOrderBtn').addEventListener('click', cancelEditOrder);
    el('findEditOrderBtn').addEventListener('click', findOrderByProtocol);
    el('editProtocolInput').addEventListener('input', event => {
      event.target.value = String(event.target.value || '').toUpperCase().replace(/\s+/g, '');
    });
    el('editProtocolInput').addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        findOrderByProtocol();
      }
    });
    el('unitSelect').addEventListener('change', () => checkExistingOrderForUnit());
    el('phoneInput').addEventListener('input', event => {
      event.target.value = formatPhone(event.target.value);
    });

    $all('[data-back]').forEach(button => {
      button.addEventListener('click', () => goToStep(Number(button.dataset.back)));
    });

    el('adminAccessBtn').addEventListener('click', openAdmin);
    el('backToOrdersBtn').addEventListener('click', () => {if(state.boot?.configuracao?.pedidosAbertos){showOnly('appView');resetApp();}else showOnly('closedView');});
    el('accountLogout').addEventListener('click',logout);
    el('historyBtn').addEventListener('click',openHistory);
    el('historyBack').addEventListener('click',()=>location.reload());
    el('historyUnit').addEventListener('change',loadHistory);
    el('historyRefresh').addEventListener('click',()=>void loadHistory());
    el('paymentFilter').addEventListener('change',renderPaymentRows);
    el('paymentCSV').addEventListener('click',()=>paymentExport('csv'));
    el('paymentPDF').addEventListener('click',()=>paymentExport('pdf'));
    el('adminUsersBtn').addEventListener('click',openUsers);
    el('adminAuditBtn').addEventListener('click',openAudit);
    el('usersBack').addEventListener('click',openAdmin);
    el('auditBack').addEventListener('click',openAdmin);
    el('userForm').addEventListener('submit',saveUser);
    el('userRole').addEventListener('change',()=>{el('userUnit').disabled=el('userRole').value==='TESOUREIRO';});
    el('userList').addEventListener('click',e=>{const b=e.target.closest('[data-email]');if(b)editUser(b.dataset.email);});
    el('adminRefreshBtn').addEventListener('click', () => {
      if (state.admin.pricesDirty && !window.confirm('Existem alterações de preços não salvas. Deseja descartá-las e atualizar o painel?')) return;
      state.admin.pricesDirty = false;
      loadAdminDashboard();
    });
    el('adminPeriodSelect').addEventListener('change', event => {
      if (state.admin.pricesDirty && !window.confirm('Existem alterações de preços não salvas. Deseja descartá-las e trocar o período?')) {
        event.target.value = state.admin.periodoSelecionado;
        return;
      }
      state.admin.pricesDirty = false;
      state.admin.periodoSelecionado = event.target.value;
      state.admin.filter = 'all';
      el('adminUnitFilter').value = 'all';
      loadAdminDashboard();
    });
    el('adminLogoutBtn').addEventListener('click', adminLogout);
    el('adminUnitFilter').addEventListener('change', event => {
      state.admin.filter = event.target.value;
      renderAdminUnitList();
    });
    el('copyPendingBtn').addEventListener('click', copyPendingMessage);
    el('whatsappPendingBtn').addEventListener('click', preparePendingWhatsApp);
    el('toggleOrdersBtn').addEventListener('click', toggleOrdersStatus);
    el('adminUnitList').addEventListener('click', event => {
      const row = event.target.closest('[data-admin-unit]');
      if (row) openAdminOrder(row.dataset.adminUnit);
    });
    el('adminOrderModalClose').addEventListener('click', closeAdminOrderModal);
    el('adminOrderModal').addEventListener('click', event => {
      if (event.target === el('adminOrderModal')) closeAdminOrderModal();
    });
    el('adminShareOrderPdfBtn').addEventListener('click', shareAdminOrderPdf);
    el('adminDownloadOrderPdfBtn').addEventListener('click', downloadAdminOrderPdf);
    el('adminConfirmFinancialBtn').addEventListener('click', confirmAdminOrderFinancial);
    el('adminOrderWhatsappBtn').addEventListener('click', prepareOrderFinancialWhatsApp);
    el('adminMarkSentBtn').addEventListener('click', markAdminOrderSent);
    el('adminSavePricesBtn').addEventListener('click', saveAdminPrices);
    el('adminResetPricesBtn').addEventListener('click', () => { state.admin.pricesDirty = false; renderAdminPricesEditor(); });
    el('adminPricesBody').addEventListener('input', handleAdminPriceInput);
    el('adminPricesBody').addEventListener('focusin', event => {
      if (!event.target.matches('.admin-price-input')) return;
      window.setTimeout(() => event.target.select(), 0);
    });
    el('adminSaveDeadlineBtn').addEventListener('click', saveAdminDeadline);
    el('adminStartNextPeriodBtn').addEventListener('click', startAdminNextPeriod);
    el('adminReversePeriodBtn').addEventListener('click', reverseAdminPeriod);
    $all('[data-admin-jump]').forEach(button => {
      button.addEventListener('click', () => {
        const target = el(button.dataset.adminJump);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function renderBoot() {
    const { configuracao, unidades, produtos } = state.boot;

    el('periodLabel').textContent = `${ordinal(configuracao.trimestre)} Trimestre de ${configuracao.ano}`;
    el('reviewPeriod').textContent = el('periodLabel').textContent;

    if (configuracao.dataLimite) {
      el('deadlineWrap').classList.remove('hidden');
      el('deadlineLabel').textContent = formatDate(configuracao.dataLimite);
    }

    const select = el('unitSelect');
    select.innerHTML = '<option value="">Selecione...</option>' + unidades
      .map(unit => `<option value="${escapeHtml(unit.id)}">${escapeHtml(unit.nome)}</option>`)
      .join('');

    applyUnit();
    fillProfile();
    const savedDraft=draftRead();
    produtos.forEach(product => { state.quantities[product.id] = Math.max(0,Math.min(9999,parseInt(savedDraft[product.id],10)||0)); });
    renderCatalog(produtos);
    syncQuantityInputs();

    if (!configuracao.pedidosAbertos) {
      el('closedMessage').textContent = configuracao.dataLimite
        ? `O período de pedidos do ${ordinal(configuracao.trimestre)} trimestre de ${configuracao.ano} está encerrado.`
        : 'O período de pedidos está fechado pela Tesouraria da EBD.';
      showOnly('closedView');
      return;
    }

    el('loadingView').classList.add('hidden');
    el('appView').classList.remove('hidden');
    goToStep(1);
  }

  function cleanOrderName(n){return String(n||'').replace(/ - [0-9]{2,5}[A-Z]{1,3}$/,'');}
  function renderCatalog(products) {
    const groups = new Map();
    products.forEach(product => {
      if (!groups.has(product.categoria)) groups.set(product.categoria, []);
      groups.get(product.categoria).push(product);
    });

    const container = el('catalogContainer');
    container.innerHTML = '';

    groups.forEach((items, category) => {
      const section = document.createElement('section');
      section.className = 'category-card';
      section.innerHTML = `<h2 class="category-title">${escapeHtml(category)}</h2>`;

      items.forEach(product => {
        const row = document.createElement('div');
        row.className = 'product-row';
        row.innerHTML = `
          <div class="product-name">${escapeHtml(cleanOrderName(product.nome))}<small class="product-price" data-price-product="${escapeHtml(product.id)}"></small><small class="product-subtotal" data-subtotal-product="${escapeHtml(product.id)}"></small></div>
          <div class="qty-control" aria-label="Quantidade de ${escapeHtml(cleanOrderName(product.nome))}">
            <button type="button" class="qty-btn" data-delta="-1" data-product="${escapeHtml(product.id)}" aria-label="Diminuir">−</button>
            <input class="qty-input" type="number" min="0" max="9999" step="1" inputmode="numeric" value="0" data-product="${escapeHtml(product.id)}" aria-label="Quantidade">
            <button type="button" class="qty-btn" data-delta="1" data-product="${escapeHtml(product.id)}" aria-label="Aumentar">+</button>
          </div>`;
        section.appendChild(row);
      });

      container.appendChild(section);
    });

    updateRunningTotal();
    container.addEventListener('click', event => {
      const button = event.target.closest('.qty-btn');
      if (!button) return;
      const id = button.dataset.product;
      const delta = Number(button.dataset.delta);
      setQuantity(id, Number(state.quantities[id] || 0) + delta);
    });

    container.addEventListener('input', event => {
      if (!event.target.matches('.qty-input')) return;
      const id = event.target.dataset.product;
      setQuantity(id, event.target.value, false);
    });
  }

  function openEditOrderPanel() {
    el('editOrderPanel').classList.remove('hidden');
    el('existingOrderBanner').classList.add('hidden');
    window.setTimeout(() => el('editProtocolInput').focus(), 50);
  }

  function cancelEditOrder() {
    state.editProtocol = '';
    state.existingOrder = null;
    state.unitHasExistingOrder = false;
    state.lastSubmittedOrder = null;
    draftClear();
    el('editProtocolInput').value = '';
    el('editOrderPanel').classList.add('hidden');
    el('existingOrderBanner').classList.add('hidden');
    el('unitSelect').disabled = false;
    el('unitSelect').value = '';
    applyUnit();
    el('responsibleInput').value = '';
    el('phoneInput').value = '';
    fillProfile();
    Object.keys(state.quantities).forEach(id => { state.quantities[id] = 0; });
    syncQuantityInputs();
    toast('Alteração cancelada. Você pode fazer um novo pedido normalmente.');
  }

  async function checkExistingOrderForUnit() {
    if (state.editProtocol || !state.boot) return false;
    const unitId = el('unitSelect').value;
    state.unitHasExistingOrder = false;
    if (!unitId) return false;

    beginBusy('Verificando pedido...');
    try {
      const response = await apiRead('pedidoExiste', {
        unidadeId: unitId,
        ano: state.boot.configuracao.ano,
        trimestre: state.boot.configuracao.trimestre
      });
      state.unitHasExistingOrder = Boolean(response?.ok && response?.existe);
      return state.unitHasExistingOrder;
    } catch (error) {
      console.warn('Não foi possível verificar pedido existente:', error);
      return false;
    } finally {
      endBusy();
    }
  }

  async function continueFromIdentification() {
    if (!validateIdentification()) return;

    if (!state.editProtocol) {
      const exists = await checkExistingOrderForUnit();
      if (exists) {
        offerExistingOrderCorrection();
        return;
      }
    }

    goToStep(2);
  }

  function offerExistingOrderCorrection() {
    const unit = state.boot?.unidades?.find(item => item.id === el('unitSelect').value);
    const unitName = unit?.nome || 'esta Sede / congregação';
    const wantsCorrection = window.confirm(
      `Já existe um pedido enviado para ${unitName} neste trimestre.\n\nDeseja corrigir o pedido existente?`
    );

    if (wantsCorrection) {
      goToStep(1);
      openHistory();
    } else {
      toast('O pedido existente foi mantido. Nenhum novo pedido foi criado.');
    }
  }

  async function findOrderByProtocol() {
    if (!state.boot) return;
    const protocolo = String(el('editProtocolInput').value || '').trim().toUpperCase();
    if (protocolo.length < 8) {
      toast('Informe o número completo do protocolo.', true);
      el('editProtocolInput').focus();
      return;
    }

    const button = el('findEditOrderBtn');
    const original = button.textContent;
    button.disabled = true;
    button.textContent = 'Localizando...';
    beginBusy('Consultando pedido...');

    try {
      const response = await apiRead('pedidoPorProtocolo', { protocolo }, 10000);
      if (!response?.ok) throw new Error(response?.message || 'Não foi possível localizar o pedido.');
      if (!response.pedido) {
        toast('Protocolo não localizado no trimestre atual. Confira o número e tente novamente.', true);
        return;
      }

      const pedido = response.pedido;
      const periodoLocalizado = `${ordinal(pedido.trimestre)} Trimestre de ${pedido.ano}`;
      if (!window.confirm(`Pedido localizado\n\nSede / Congregação: ${pedido.unidade}\nPeríodo: ${periodoLocalizado}\nProtocolo: ${pedido.protocolo}\n\nDeseja editar este pedido?`)) return;

      applyExisting(pedido);
    } catch (error) {
      console.error(error);
      toast(error.message || 'Não foi possível localizar o pedido.', true);
    } finally {
      endBusy();
      button.disabled = false;
      button.textContent = original;
    }
  }

  function applyExisting(pedido){
    showOnly('appView');goToStep(1);
      state.existingOrder = pedido;
      state.editProtocol = pedido.protocolo;
      state.unitHasExistingOrder = false;
      state.lastSubmittedOrder = null;

      el('unitSelect').value = pedido.unidadeId || '';
      el('unitSelect').disabled = true;
      el('responsibleInput').value = pedido.responsavel || '';
      el('phoneInput').value = pedido.telefone || '';

      Object.keys(state.quantities).forEach(id => { state.quantities[id] = 0; });
      (pedido.itens || []).forEach(item => {
        if (Object.prototype.hasOwnProperty.call(state.quantities, item.produtoId)) {
          state.quantities[item.produtoId] = Number(item.quantidade) || 0;
        }
      });
      syncQuantityInputs();

      el('existingOrderTitle').textContent = `Pedido localizado: ${pedido.protocolo}`;
      el('existingOrderText').textContent = `${pedido.unidade} • ${ordinal(pedido.trimestre)} Trimestre de ${pedido.ano}. As quantidades foram carregadas e podem ser corrigidas.`;
      el('existingOrderBanner').classList.remove('hidden');
      el('editOrderPanel').classList.add('hidden');
      toast('Pedido localizado. Confira os dados e continue para alterar as quantidades.');
      el('responsibleInput').focus();
  }
  async function openHistory(focus=null){
    if(!state.boot)return;
    showOnly('historyView');
    const units=state.boot.unidades;const select=el('historyUnit');
    const selected=el('unitSelect').value||select.value||units[0]?.id;
    select.innerHTML=units.map(u=>`<option value="${escapeHtml(u.id)}">${escapeHtml(u.nome)}</option>`).join('');
    select.value=selected;select.disabled=!isAdmin();
    return await loadHistory(focus?.tela==='meuPedido'?focus:null);
  }
  async function loadHistory(focus=null){
    const target=el('historyList');target.textContent='Carregando...';
    try{
      const r=await apiRequest({action:'meusPedidos',unidadeId:el('historyUnit').value});
      if(!r.ok)throw new Error(r.message);
      target.replaceChildren();
      if(!r.pedidos.length)target.textContent='Nenhum pedido registrado.';
      let selectedCard=null;
      r.pedidos.forEach(p=>{
        const card=document.createElement('div');card.className='h4-record';
        const title=document.createElement('strong');title.textContent=`${ordinal(p.trimestre)} Trimestre de ${p.ano} • ${p.unidade}`;
        const detail=document.createElement('p');detail.textContent=`${p.protocolo} • ${p.total} exemplares • ${totalPriceText(p.valorTotal)}`;
        const pdf=document.createElement('button');pdf.className='btn secondary compact';pdf.textContent='Baixar PDF';pdf.onclick=async()=>{try{const data=buildAdminOrderPdfData(p);downloadBlob(await generateOrderPdf(data),buildOrderPdfFilename(data));}catch(e){toast('Não foi possível gerar o PDF.',true);}};
        card.append(title,detail,pdf,paymentPanel(p));
        if(focus?.tela==='meuPedido'&&p.ano===Number(focus.ano)&&p.trimestre===Number(focus.trimestre)&&p.unidadeId===focus.unidadeId){
          selectedCard=card;
          const status=document.createElement('p');status.textContent='Conferência do pedido: '+(['CONFERIDO','COMPROVANTE ENVIADO'].includes(p.situacaoFinanceira)?'Concluída':'Aguardando conferência');card.append(status);
          const items=document.createElement('ul');
          for(const item of p.itens||[]){const li=document.createElement('li');li.textContent=cleanOrderName(item.produto)+' — '+item.quantidade+' exemplar(es)';items.append(li);}
          card.append(items);
        }
        if(p.editavel&&p.ano===state.boot.configuracao.ano&&p.trimestre===state.boot.configuracao.trimestre){const edit=document.createElement('button');edit.className='btn primary compact';edit.textContent='Corrigir pedido';edit.onclick=()=>applyExisting(p);card.append(edit);}
        target.append(card);
      });
      return focus?notifHighlight(selectedCard):true;
    }catch(e){target.textContent=e.message||'Não foi possível carregar os pedidos.';return false;}
  }
  let usuariosH4=[],solicitacoesH42=[],unidadesH42=[];
  function renderUsersResult(r){
    usuariosH4=r.usuarios||[];solicitacoesH42=r.solicitacoes||[];unidadesH42=r.unidades||[];
    el('userUnit').innerHTML=unidadesH42.map(u=>`<option value="${escapeHtml(u.id)}">${escapeHtml(u.nome)}</option>`).join('');
    renderUsers();renderRequests();renderCodes();
  }
  async function openUsers(){
    if(!isAdmin())return;
    showOnly('usersView');el('accessRequests').textContent='Carregando...';
    try{const r=await apiRequest({action:'adminUsuarios'});if(!r.ok)throw new Error(r.message);renderUsersResult(r);return true;}catch(e){el('accessRequests').textContent=e.message;return false;}
  }
  function nameForUnit(id){return unidadesH42.find(x=>x.id===id)?.nome||id||'Sem congregação';}
  function renderUsers(){
    const t=el('userList');t.replaceChildren();
    usuariosH4.forEach(u=>{const row=document.createElement('div');row.className='h4-record';const name=document.createElement('strong');name.textContent=u.nome||u.email;const detail=document.createElement('p');detail.textContent=[u.nome?u.email:'',u.telefone?formatPhone(u.telefone):'',u.perfil==='TESOUREIRO'?'Tesoureiro':nameForUnit(u.unidadeId),u.ativo?'Ativo':'Bloqueado'].filter(Boolean).join(' • ');const b=document.createElement('button');b.className='btn secondary compact';b.dataset.email=u.email;b.textContent='Editar acesso';row.append(name,detail,b);t.append(row);});
  }
  function renderRequests(){
    const t=el('accessRequests');t.replaceChildren();
    const pend=solicitacoesH42.filter(r=>r.situacao==='PENDENTE');
    el('accessPendingCount').textContent=String(pend.length);
    el('adminUsersBtn').textContent=pend.length?'Gerenciar usuários ('+pend.length+' pendente'+(pend.length===1?'':'s')+')':'Gerenciar usuários';
    if(!solicitacoesH42.length){const p=document.createElement('p');p.className='muted';p.textContent='Nenhuma solicitação de acesso.';t.append(p);return;}
    for(const r of solicitacoesH42){
      const row=document.createElement('article');row.className='h4-record h42-request';row.dataset.requestEmail=r.email;row.dataset.requestUnit=r.unidadeId;
      const title=document.createElement('strong');title.textContent=r.nome||r.email;
      const unit=document.createElement('p');unit.textContent=nameForUnit(r.unidadeId)+' • '+r.situacao;
      const info=document.createElement('p');info.textContent=[r.email,formatPhone(r.telefone),formatDateTime(r.solicitadoEm)].filter(Boolean).join(' • ');
      row.append(title,unit,info);
      if(r.situacao==='PENDENTE'){
        const actions=document.createElement('div');actions.className='actions';
        if(/^\d{10,11}$/.test(String(r.telefone))){const w=document.createElement('a');w.className='btn whatsapp compact';w.textContent='Conferir no WhatsApp';w.href='https://wa.me/55'+r.telefone+'?text='+encodeURIComponent('Paz do Senhor, '+r.nome+'! Estamos conferindo seu cadastro como responsável por '+nameForUnit(r.unidadeId)+' para os pedidos de revistas da EBD.');w.target='_blank';w.rel='noopener noreferrer';actions.append(w);}
        for(const [label,decisao,cls] of [['Aprovar','APROVAR','primary'],['Rejeitar','REJEITAR','secondary']]){
          const b=document.createElement('button');b.type='button';b.className='btn '+cls+' compact';b.textContent=label;
          b.onclick=async()=>{if(!window.confirm(label+' a solicitação de '+r.nome+' para '+nameForUnit(r.unidadeId)+'?'))return;actions.querySelectorAll('button').forEach(x=>x.disabled=true);try{const result=await apiRequest({action:'adminDecidirAcesso',requestId:createRequestId(),email:r.email,decisao});if(!result.ok)throw new Error(result.message);renderUsersResult(result);toast('Solicitação atualizada.');}catch(e){toast(e.message,true);actions.querySelectorAll('button').forEach(x=>x.disabled=false);}};actions.append(b);
        }row.append(actions);
      }t.append(row);
    }
  }
  function renderCodes(){
    const t=el('congregationCodes');t.replaceChildren();
    for(const u of unidadesH42){
      if(!u.codigo)continue;
      const row=document.createElement('div');row.className='h42-code-row';
      const name=document.createElement('strong');name.textContent=u.nome;
      const code=document.createElement('span');code.textContent=u.codigo;
      const b=document.createElement('button');b.type='button';b.className='btn secondary compact';b.textContent='Copiar';b.onclick=async()=>{try{await copyText(u.codigo);toast('Código copiado.');}catch(e){toast('Selecione o código para copiar.',true);}};
      row.append(name,code,b);t.append(row);
    }
  }
  function editUser(email){const u=usuariosH4.find(x=>x.email===email);if(!u)return;el('manualUserDetails').open=true;el('userEmail').value=u.email;el('userRole').value=u.perfil;el('userUnit').value=u.unidadeId||unidadesH42[0]?.id||'';el('userUnit').disabled=u.perfil==='TESOUREIRO';el('userActive').checked=u.ativo;el('userEmail').focus();}
  async function saveUser(e){
    e.preventDefault();const b=el('userSave');b.disabled=true;
    try{const r=await apiRequest({action:'adminSalvarUsuario',requestId:createRequestId(),email:el('userEmail').value,perfil:el('userRole').value,unidadeId:el('userUnit').value,ativo:el('userActive').checked});if(!r.ok)throw new Error(r.message);renderUsersResult(r);el('userForm').reset();el('userUnit').disabled=false;toast('Acesso salvo.');}catch(e){toast(e.message,true);}finally{b.disabled=false;}
  }
  async function openAudit(){
    if(!isAdmin())return;showOnly('auditView');const t=el('auditList');t.textContent='Carregando...';
    try{const r=await apiRequest({action:'adminAuditoria'});if(!r.ok)throw new Error(r.message);t.replaceChildren();if(!r.registros.length)t.textContent='Nenhuma operação H4 registrada.';r.registros.forEach(x=>{const row=document.createElement('div');row.className='h4-record';const title=document.createElement('strong');title.textContent=x[1]+' • '+formatDateTime(x[0]);const detail=document.createElement('p');detail.textContent=[x[5],x[4],x[2]+'T'+x[3],x[7]].filter(Boolean).join(' • ');row.append(title,detail);t.append(row);});}catch(e){t.textContent=e.message;}
  }
  function setQuantity(productId, rawValue, updateInput = true) {
    let value = parseInt(rawValue, 10);
    if (!Number.isFinite(value) || value < 0) value = 0;
    if (value > 9999) value = 9999;
    state.quantities[productId] = value;

    if (updateInput) {
      const input = document.querySelector(`.qty-input[data-product="${cssEscape(productId)}"]`);
      if (input) input.value = value;
    }
    updateRunningTotal();
  }

  function syncQuantityInputs() {
    $all('.qty-input').forEach(input => {
      input.value = state.quantities[input.dataset.product] || 0;
    });
    updateRunningTotal();
  }

  function unitPrice(product) {
    const old = state.existingOrder?.itens?.find(it => it.produtoId === product.id && it.precoFixado);
    const v = old ? old.valorUnitario : product.valorUnitario;
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
  }
  function priceText(value) { return value == null ? 'Preço a definir' : formatCurrency(value); }
  function sumPrices(items) {
    return items.some(it => it.valorUnitario == null) ? null :
      items.reduce((sum,it) => sum + Math.round(it.valorUnitario * 100) * it.quantidade, 0) / 100;
  }
  function totalPriceText(value) { return value == null ? 'A definir' : formatCurrency(value); }
  function updateRunningTotal() {
    el('runningTotal').textContent = String(getTotal());
    el('runningValue').textContent = totalPriceText(sumPrices(getSelectedItems()));
    el('endTotal').textContent=el('runningTotal').textContent;el('endValue').textContent=el('runningValue').textContent;
    for (const product of state.boot?.produtos || []) {
      const v=unitPrice(product), q=Number(state.quantities[product.id] || 0);
      const label=document.querySelector(`[data-price-product="${cssEscape(product.id)}"]`);
      const subtotal=document.querySelector(`[data-subtotal-product="${cssEscape(product.id)}"]`);
      if(label) label.textContent = v == null ? 'Preço a definir' : formatCurrency(v) + ' / un.';
      if(subtotal) subtotal.textContent = q ? 'Subtotal: ' + totalPriceText(v == null ? null : Math.round(v*100)*q/100) : '';
    }
  }

  function getTotal() {
    return Object.values(state.quantities).reduce((sum, value) => sum + (Number(value) || 0), 0);
  }

  function validateIdentification() {
    const unit = el('unitSelect').value;
    const responsible = el('responsibleInput').value.trim();
    const phone = el('phoneInput').value.trim();

    if (!unit) {
      toast('Selecione a Sede ou a congregação.', true);
      el('unitSelect').focus();
      return false;
    }
    if (responsible.length < 3) {
      toast('Informe o nome do responsável pelo pedido.', true);
      el('responsibleInput').focus();
      return false;
    }
    if (phone.replace(/\D/g, '').length < 10) {
      toast('Informe um telefone/WhatsApp válido.', true);
      el('phoneInput').focus();
      return false;
    }
    return true;
  }

  function renderReview() {
    const unit = state.boot.unidades.find(item => item.id === el('unitSelect').value);
    el('reviewUnit').textContent = unit?.nome || '—';
    el('reviewResponsible').textContent = el('responsibleInput').value.trim();
    el('reviewPhone').textContent = el('phoneInput').value.trim();
    el('reviewPeriod').textContent = el('periodLabel').textContent;

    const items = getSelectedItems();
    el('reviewBody').innerHTML = items.map(item => `
        <tr>
          <td>${escapeHtml(item.nome)}</td>
          <td>${item.quantidade}</td>
          <td>${escapeHtml(priceText(item.valorUnitario))}</td>
          <td>${escapeHtml(totalPriceText(item.subtotal))}</td>
        </tr>`).join('');
    el('reviewTotal').textContent = String(getTotal());
    el('reviewValue').textContent = totalPriceText(sumPrices(items));
    el('reviewPendingPrices').classList.toggle('hidden',sumPrices(items)!==null);
  }

  async function submitOrder() {
    if (state.isSubmitting) return;
    if (!validateIdentification() || getTotal() <= 0) return;

    if (!state.editProtocol) {
      const exists = await checkExistingOrderForUnit();
      if (exists) {
        offerExistingOrderCorrection();
        return;
      }
    }

    state.isSubmitting = true;
    const button = el('submitBtn');
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Enviando...';
    beginBusy(state.editProtocol ? 'Salvando correção...' : 'Enviando pedido...');

    const requestId = createRequestId();
    const payload = {
      action: 'salvarPedido',
      requestId,
      unidadeId: el('unitSelect').value,
      responsavel: el('responsibleInput').value.trim(),
      telefone: el('phoneInput').value.trim(),
      edicaoProtocolo: state.editProtocol || '',
      ano: state.boot.configuracao.ano,
      trimestre: state.boot.configuracao.trimestre,
      itens: state.boot.produtos
        .map(product => ({ produtoId: product.id, quantidade: Number(state.quantities[product.id] || 0), valorEsperado: unitPrice(product) }))
        .filter(item => item.quantidade > 0)
    };

    try {
      const confirmation=await apiRequest(payload);
      if(!confirmation?.ok){const error=new Error(confirmation?.message||'Não foi possível enviar o pedido.');error.code=confirmation?.code;throw error;}
      draftClear();
      showSuccess(confirmation);
    } catch (error) {
      console.error(error);
      const message = String(error?.message || '');
      if (/já existe um pedido/i.test(message)) {
        state.unitHasExistingOrder = true;
        offerExistingOrderCorrection();
      } else if (error.code === 'PRICE_CHANGED') {
        try {
          const boot=await apiRead('bootstrap');
          if(!boot.ok || boot.versao!=='2.1' || boot.configuracao.ano!==state.boot.configuracao.ano || boot.configuracao.trimestre!==state.boot.configuracao.trimestre) throw new Error('Período alterado. Reabra o aplicativo.');
          state.boot=boot;
          if(state.editProtocol){const res=await apiRead('pedidoPorProtocolo',{protocolo:state.editProtocol});if(!res.ok||!res.pedido)throw new Error('Reabra a correção do pedido.');state.existingOrder=res.pedido;}
          updateRunningTotal();renderReview();toast('Preços atualizados. Confira e confirme novamente.',true);
        } catch(e){toast(e.message || 'Atualize a página e revise os preços.',true);}
      } else {
        toast(message || 'Não foi possível confirmar o envio. Verifique sua internet e tente novamente.', true);
      }
    } finally {
      endBusy();
      state.isSubmitting = false;
      button.disabled = false;
      button.textContent = originalText;
    }
  }

  function showSuccess(confirmation) {
    $all('.step-panel').forEach(panel => panel.classList.add('hidden'));
    el('successView').classList.remove('hidden');

    const protocolo = confirmation.protocolo || '—';
    const unidade = confirmation.unidade || el('reviewUnit').textContent || '—';
    const periodo = el('periodLabel').textContent;
    const responsavel = el('responsibleInput').value.trim();
    const telefone = el('phoneInput').value.trim();
    const itens = (confirmation.itens || []).map(item=>({...item,nome:cleanOrderName(item.produto)}));
    const total = Number(confirmation.total);
    const valorTotal = confirmation.valorTotal;

    const atualizado = Boolean(confirmation.atualizado || state.editProtocol);
    el('successTitle').textContent = atualizado ? 'Pedido atualizado com sucesso' : 'Pedido enviado com sucesso';
    el('protocolLabel').textContent = protocolo;
    el('successSummary').innerHTML = `
      <strong>${escapeHtml(unidade)}</strong><br>
      ${escapeHtml(periodo)}<br>
      Total: <strong>${total} exemplares</strong>`;

    el('successOrderItems').innerHTML = itens
      .map(item => `
        <div class="success-order-row">
          <span>${escapeHtml(item.nome)}<small class="product-price">${item.quantidade} × ${escapeHtml(priceText(item.valorUnitario))}</small></span>
          <strong>${escapeHtml(totalPriceText(item.subtotal))}</strong>
        </div>`)
      .join('');
    el('successOrderTotal').textContent = String(total);
    el('successOrderValue').textContent = totalPriceText(valorTotal);
    el('successPendingPrices').classList.toggle('hidden',valorTotal!=null);

    state.lastSubmittedOrder = {
      protocolo,
      unidade,
      periodo,
      responsavel,
      telefone,
      itens,
      total,
      valorTotal,
      atualizado
    };

    el('whatsappOrderLink').href = 'https://wa.me/?text=' + encodeURIComponent(buildOrderShareMessage(state.lastSubmittedOrder, false));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function getSelectedItems() {
    if (!state.boot?.produtos) return [];
    return state.boot.produtos
      .map(product => ({
        nome: cleanOrderName(product.nome),
        produtoId: product.id,
        quantidade: Number(state.quantities[product.id] || 0),
        valorUnitario: unitPrice(product),
        subtotal: unitPrice(product)==null ? null : Math.round(unitPrice(product)*100)*Number(state.quantities[product.id] || 0)/100
      }))
      .filter(item => item.quantidade > 0);
  }

  function buildOrderShareMessage({ protocolo, unidade, periodo, responsavel, total, itens = [], valorTotal = null, atualizado = false }, anexado = true) {
    const local = String(unidade || '').trim().toLowerCase() === 'sede'
      ? 'da Sede'
      : `da Congregação ${unidade}`;
    const tipo = atualizado ? 'pedido atualizado' : 'pedido';
    return [
      'A Paz do Senhor!',
      '',
      `Segue o ${tipo} das revistas do ${periodo} ${local}.`,
      `Responsável: ${responsavel}`,
      `Protocolo: ${protocolo}`,
      ...itens.map(i=>`${i.quantidade} × ${i.nome} — ${priceText(i.valorUnitario)} = ${totalPriceText(i.subtotal)}`),
      '',
      `Total: ${Number(total || 0)} exemplares`,
      `Valor total do pedido: ${totalPriceText(valorTotal)}`,
      ...(valorTotal==null?['Há produtos com preço a definir.']:[]),
      '',
      anexado ? `O ${tipo} completo segue em PDF anexo.` : 'Guarde este protocolo para consultar ou corrigir o pedido.'
    ].join('\n');
  }

  async function downloadReceipt() {
    const order=state.lastSubmittedOrder;
    if(!order)return;
    const button=el('downloadReceiptBtn');
    button.disabled=true;
    beginBusy('Gerando comprovante...');
    try { downloadBlob(await generateOrderPdf(order), buildOrderPdfFilename(order)); toast('Comprovante baixado.'); }
    catch(error){ console.error(error); toast('Não foi possível gerar o PDF.',true); }
    finally { button.disabled=false; endBusy(); }
  }

  async function shareLastOrderPdf() {
    const order = state.lastSubmittedOrder;
    if (!order) {
      toast('Não foi possível localizar os dados do pedido para gerar o PDF.', true);
      return;
    }

    const button = el('sharePdfBtn');
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Gerando PDF...';
    beginBusy('Gerando PDF...');

    try {
      const blob = await generateOrderPdf(order);
      const filename = buildOrderPdfFilename(order);
      const file = new File([blob], filename, { type: 'application/pdf' });
      const text = buildOrderShareMessage(order);

      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: `Pedido de Revistas EBD - ${order.unidade}`,
          text,
          files: [file]
        });
        return;
      }

      downloadBlob(blob, filename);
      toast('PDF baixado. Use Enviar pelo WhatsApp, escolha o destinatário e anexe o arquivo se desejar.');
    } catch (error) {
      if (error?.name === 'AbortError') return;
      console.error(error);
      toast('Não foi possível gerar ou compartilhar o PDF. Tente novamente.', true);
    } finally {
      endBusy();
      button.disabled = false;
      button.textContent = originalText;
    }
  }

  async function generateOrderPdf(order) {
    if (!window.jspdf?.jsPDF) {
      throw new Error('Biblioteca de PDF não carregada.');
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 15;
    const contentWidth = pageWidth - (margin * 2);
    const navy = [10, 52, 91];
    const blue = [15, 101, 168];
    const cyan = [16, 176, 200];
    const ink = [22, 43, 63];
    const muted = [91, 112, 131];
    const line = [220, 231, 239];
    const soft = [244, 249, 252];

    // Cabeçalho institucional
    doc.setFillColor(...navy);
    doc.rect(0, 0, pageWidth, 47, 'F');
    doc.setFillColor(...cyan);
    doc.rect(0, 44, pageWidth, 3, 'F');

    try {
      // Chama institucional branca, sem caixa ou moldura.
      const logo = await loadImageDataUrl('img/logo-pdf-branca.png?v=H3.1');
      const logoHeight = 32;
      const logoWidth = logoHeight * (1066 / 1476);
      doc.addImage(logo, 'PNG', margin + (28 - logoWidth) / 2, 6, logoWidth, logoHeight, undefined, 'FAST');
    } catch (error) {
      // Mantém o cabeçalho textual legível se a imagem estiver indisponível.
      console.warn('Logo do comprovante indisponível:', error);
    }

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text('PEDIDO DE REVISTAS EBD', 49, 18);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.text('AD Viçosa Madureira • Tesouraria da Escola Bíblica Dominical', 49, 25);
    doc.setFontSize(9.5);
    doc.text('Documento de pedido • não fiscal', 49, 31.5);

    // Identificação do pedido
    let y = 58;
    doc.setTextColor(...ink);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('Identificação do pedido', margin, y);
    y += 5;

    doc.setFillColor(...soft);
    doc.setDrawColor(...line);
    doc.roundedRect(margin, y, contentWidth, 37, 3, 3, 'FD');

    const leftX = margin + 6;
    const rightX = margin + 98;
    const topY = y + 8;
    pdfLabelValue(doc, 'Sede / Congregação', order.unidade, leftX, topY, ink, muted, 78);
    pdfLabelValue(doc, 'Período', order.periodo, rightX, topY, ink, muted, 74);
    pdfLabelValue(doc, 'Responsável', order.responsavel, leftX, topY + 14, ink, muted, 78);
    pdfLabelValue(doc, 'Protocolo', order.protocolo, rightX, topY + 14, ink, muted, 74);
    y += 47;

    // Tabela de itens
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(...ink);
    doc.text('Revistas e materiais solicitados', margin, y);
    y += 6;

    const tableX = margin;
    const tableW = contentWidth;
    const qtyW = 16, priceW = 31, subW = 35;
    const nameW = tableW - qtyW - priceW - subW;
    const priceX = tableX + nameW + qtyW;
    const subX = priceX + priceW;
    const rowH = 8;

    const drawTableHeader = () => {
      doc.setFillColor(...blue);
      doc.roundedRect(tableX, y, tableW, rowH, 2, 2, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.text('Revista / material', tableX + 4, y + 5.4);
      doc.text('Qtd.', tableX + nameW + (qtyW / 2), y + 5.4, { align: 'center' });
      doc.text('Valor unit.', subX - 3, y + 5.4, {align:'right'});
      doc.text('Subtotal', tableX + tableW - 3, y + 5.4, {align:'right'});
      y += rowH;
    };

    drawTableHeader();

    order.itens.forEach((item, index) => {
      doc.setFont('helvetica', 'normal');doc.setFontSize(9.2);
      const wrapped = doc.splitTextToSize(cleanOrderName(item.nome), nameW - 8);
      const actualRowH = Math.max(rowH, wrapped.length * 4.2 + 3.5);
      if (y + actualRowH + 58 > pageHeight) {
        addPdfFooter(doc, pageWidth, pageHeight, order.protocolo, navy, muted);
        doc.addPage();
        y = 18;
        drawTableHeader();
      }

      if (index % 2 === 0) {
        doc.setFillColor(248, 251, 253);
        doc.rect(tableX, y, tableW, actualRowH, 'F');
      }
      doc.setDrawColor(...line);
      doc.line(tableX, y + actualRowH, tableX + tableW, y + actualRowH);
      [tableX+nameW,priceX,subX].forEach(x=>doc.line(x,y,x,y+actualRowH));

      doc.setTextColor(...ink);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.2);
      doc.text(wrapped, tableX + 4, y + 5.2);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.text(String(item.quantidade), tableX + nameW + (qtyW / 2), y + 5.5, { align: 'center' });
      doc.setFontSize(8.5);
      doc.text(item.valorUnitario==null?'A definir':formatCurrency(item.valorUnitario),subX-3,y+5.5,{align:'right'});
      doc.text(totalPriceText(item.subtotal),tableX+tableW-3,y+5.5,{align:'right'});
      y += actualRowH;
    });

    // Total
    if (y + 58 > pageHeight) {
      addPdfFooter(doc, pageWidth, pageHeight, order.protocolo, navy, muted);
      doc.addPage();
      y = 18;
    }
    y += 6;
    doc.setFillColor(...navy);
    doc.roundedRect(margin, y, contentWidth, 28, 3, 3, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text('TOTAL DE EXEMPLARES', margin + 6, y + 10.2);
    doc.setFontSize(15);
    doc.text(String(order.total), pageWidth - margin - 7, y + 10.5, { align: 'right' });

    doc.setFontSize(10.5);
    doc.text('VALOR TOTAL DO PEDIDO', margin + 6, y + 22);
    doc.setFontSize(13);
    doc.text(totalPriceText(order.valorTotal), pageWidth-margin-7,y+22,{align:'right'});
    if(order.valorTotal==null){doc.setTextColor(...muted);doc.setFontSize(9);doc.text('Há produtos com preço a definir.',margin,y+34);}
    addPdfFooter(doc, pageWidth, pageHeight, order.protocolo, navy, muted);
    doc.setProperties({
      title: `Pedido de Revistas EBD - ${order.unidade}`,
      subject: `${order.periodo} - ${order.protocolo}`,
      author: 'AD Viçosa Madureira - EBD',
      creator: 'Pedidos de Revistas EBD - AD Viçosa'
    });

    return doc.output('blob');
  }

  function pdfLabelValue(doc, label, value, x, y, ink, muted, maxWidth) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...muted);
    doc.text(String(label).toUpperCase(), x, y);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.2);
    doc.setTextColor(...ink);
    const text = doc.splitTextToSize(String(value || '—'), maxWidth);
    doc.text(text.slice(0, 2), x, y + 5.3);
  }

  function addPdfFooter(doc, pageWidth, pageHeight, protocolo, navy, muted) {
    const footerY = pageHeight - 10;
    doc.setDrawColor(220, 231, 239);
    doc.line(15, footerY - 4, pageWidth - 15, footerY - 4);
    doc.setTextColor(...muted);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text('Pedidos de Revistas EBD - AD Viçosa', 15, footerY);
    doc.text(`Protocolo: ${protocolo}`, pageWidth - 15, footerY, { align: 'right' });
    doc.setTextColor(...navy);
  }

  async function loadImageDataUrl(src) {
    const response = await fetch(src, { cache: 'force-cache' });
    if (!response.ok) throw new Error(`Não foi possível carregar a imagem: ${src}`);
    const blob = await response.blob();
    return blobToDataUrl(blob);
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  function buildOrderPdfFilename(order) {
    const cleanUnit = String(order.unidade || 'Congregacao')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return `Pedido_Revistas_EBD_${cleanUnit}_${order.protocolo}.pdf`;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function hasPublicDraft() {
    if (!isApproved()) return false;
    const u=state.boot.usuario;
    const defaultUnit=u.perfil==='RESPONSAVEL'?u.unidadeId:'';
    const defaultName=u.perfil==='RESPONSAVEL'?(u.nome||''):'';
    const defaultPhone=u.perfil==='RESPONSAVEL'?formatPhone(u.telefone||''):'';
    return Boolean(
      state.currentStep > 1 ||
      state.editProtocol ||
      state.lastSubmittedOrder ||
      (el('unitSelect')?.value||'') !== defaultUnit ||
      (el('responsibleInput')?.value?.trim()||'') !== defaultName ||
      (el('phoneInput')?.value?.trim()||'') !== defaultPhone ||
      getTotal() > 0 ||
      !el('editOrderPanel')?.classList.contains('hidden')
    );
  }

  function returnToHome(options = {}) {
    if(!isApproved()){location.reload();return;}
    const skipConfirm = Boolean(options && options.skipConfirm);
    const adminVisible = !el('adminView')?.classList.contains('hidden');

    if (!skipConfirm && state.admin.pricesDirty) {
      const discardPrices = window.confirm('Existem alterações de preços não salvas. Deseja descartá-las e voltar ao início?');
      if (!discardPrices) return;
      state.admin.pricesDirty = false;
    } else if (!skipConfirm && !adminVisible && hasPublicDraft() && !state.lastSubmittedOrder) {
      const discardDraft = window.confirm('Voltar ao início? Os dados ainda não enviados serão descartados.');
      if (!discardDraft) return;
    }

    closeAdminOrderModal();
    if (!state.boot || !state.boot.configuracao?.pedidosAbertos) {
      window.location.reload();
      return;
    }

    showOnly('appView');
    resetApp();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function resetApp() {
    draftClear();
    state.existingOrder = null;
    state.editProtocol = '';
    state.unitHasExistingOrder = false;
    state.lastSubmittedOrder = null;
    Object.keys(state.quantities).forEach(id => { state.quantities[id] = 0; });
    syncQuantityInputs();
    el('unitSelect').disabled = false;
    el('unitSelect').value = '';
    applyUnit();
    el('responsibleInput').value = '';
    el('phoneInput').value = '';
    fillProfile();
    el('editProtocolInput').value = '';
    el('editOrderPanel').classList.add('hidden');
    el('existingOrderBanner').classList.add('hidden');
    el('successView').classList.add('hidden');
    goToStep(1);
  }

  function goToStep(stepNumber) {
    state.currentStep = stepNumber;
    [1, 2, 3].forEach(step => {
      el(`step${step}`).classList.toggle('hidden', step !== stepNumber);
    });
    el('successView').classList.add('hidden');

    $all('.step').forEach(button => {
      const step = Number(button.dataset.step);
      button.classList.toggle('active', step === stepNumber);
      button.classList.toggle('done', step < stepNumber);
    });

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function openAdmin(){
    if(!isAdmin())return;
    showOnly('adminView');closeAdminOrderModal();await loadAdminDashboard();window.scrollTo({top:0,behavior:'smooth'});
  }
  async function loadAdminDashboard() {
    if (!isAdmin() || state.admin.isBusy) return;

    state.admin.isBusy = true;
    beginBusy('Atualizando painel...');
    try {
      const params = {};
      if (state.admin.periodoSelecionado) {
        const [ano, trimestre] = state.admin.periodoSelecionado.split('-').map(Number);
        if (ano && trimestre) {
          params.ano = ano;
          params.trimestre = trimestre;
        }
      }
      const result = await apiRead('adminDashboard', params, 12000);
      if (!result?.ok) {
        if (result?.code === 'ADMIN_SESSION_INVALID') {
          showLogin('Sua sessão administrativa expirou. Entre novamente.');
          return;
        }
        throw new Error(result?.message || 'Não foi possível carregar o painel.');
      }

      state.admin.dashboard = result;
      state.admin.periodoSelecionado = `${result.periodo.ano}-${result.periodo.trimestre}`;
      state.admin.pricesDirty = false;
      el('adminDashboardPanel').classList.remove('hidden');
      renderAdminDashboard();
    } catch (error) {
      console.error(error);
      toast(error.message || 'Não foi possível atualizar o painel.', true);
    } finally {
      endBusy();
      state.admin.isBusy = false;
    }
  }

  function renderAdminDashboard() {
    const data = state.admin.dashboard;
    if (!data) return;

    const sheetLink = el('adminSheetLink');
    sheetLink.removeAttribute('href');
    sheetLink.classList.add('hidden');

    const count=Number(data.solicitacoesPendentes||0);el('adminUsersBtn').textContent=count?'Gerenciar usuários ('+count+' pendente'+(count===1?'':'s')+')':'Gerenciar usuários';
    const p = data.periodo;
    const periodoLabel = `${ordinal(p.trimestre)} Trimestre de ${p.ano}`;
    el('adminPeriodLabel').textContent = periodoLabel;
    renderAdminPeriodSelector();
    el('metricUnits').textContent = String(data.metricas.unidades);
    el('metricReceived').textContent = String(data.metricas.recebidos);
    el('metricPending').textContent = String(data.metricas.pendentes);
    el('metricCopies').textContent = String(data.metricas.exemplares);
    el('metricChecked').textContent = String(data.metricas.conferidos || 0);
    el('metricFinancial').textContent = formatCurrency(data.metricas.valorConferido || 0);

    const totalCadastros = Number(data.metricas.unidades || 0);
    const recebidos = Number(data.metricas.recebidos || 0);
    const progresso = totalCadastros > 0 ? Math.round((recebidos / totalCadastros) * 100) : 0;
    el('adminProgressLabel').textContent = `${recebidos} de ${totalCadastros} pedidos recebidos`;
    el('adminProgressPercent').textContent = `${progresso}%`;
    el('adminProgressFill').style.width = `${Math.max(0, Math.min(100, progresso))}%`;

    if (p.atual) {
      el('adminOpenStatus').textContent = p.pedidosAbertos ? 'Pedidos abertos' : 'Pedidos fechados';
      el('adminDeadlineText').textContent = p.dataLimite
        ? `Prazo configurado: ${formatDate(p.dataLimite)}`
        : 'Nenhuma data-limite foi definida.';
      el('toggleOrdersBtn').classList.remove('hidden');
      el('toggleOrdersBtn').disabled = false;
      el('toggleOrdersBtn').textContent = p.pedidosAbertos ? 'Fechar pedidos' : 'Abrir pedidos';
      el('toggleOrdersBtn').dataset.nextOpen = p.pedidosAbertos ? 'false' : 'true';
    } else {
      el('adminOpenStatus').textContent = 'Consulta histórica';
      el('adminDeadlineText').textContent = 'Este trimestre está em modo somente leitura. Os registros permanecem preservados.';
      el('toggleOrdersBtn').classList.add('hidden');
      el('toggleOrdersBtn').disabled = true;
    }

    renderAdminUnitList();
    renderPendingList();
    renderAdminPricesEditor();
    renderAdminSettings();
    renderAdminFinancialSummary();
    renderAdminBetelSummary();
  }


  function renderAdminPeriodSelector() {
    const data = state.admin.dashboard;
    if (!data) return;
    const select = el('adminPeriodSelect');
    const periods = Array.isArray(data.periodosDisponiveis) ? data.periodosDisponiveis : [];
    select.innerHTML = periods.map(item => {
      const value = `${item.ano}-${item.trimestre}`;
      const suffix = item.atual ? ' — atual' : '';
      return `<option value="${escapeHtml(value)}">${escapeHtml(item.label + suffix)}</option>`;
    }).join('');
    select.value = `${data.periodo.ano}-${data.periodo.trimestre}`;

    const badge = el('adminHistoryModeBadge');
    badge.textContent = data.periodo.atual ? 'Período atual' : 'Histórico';
    badge.classList.toggle('history', !data.periodo.atual);
    el('adminHistoryHelp').textContent = data.periodo.atual
      ? 'Você está acompanhando o trimestre em andamento. Períodos anteriores ficam preservados para consulta.'
      : 'Consulta de um trimestre anterior. Nenhum dado histórico pode ser alterado por esta tela.';
  }

  function renderAdminUnitList() {
    const data = state.admin.dashboard;
    if (!data) return;

    const filter = state.admin.filter;
    const rows = data.unidades.filter(item => {
      if (filter === 'sent') return item.enviado;
      if (filter === 'pending') return !item.enviado;
      return true;
    });

    el('adminUnitList').innerHTML = rows.map(item => {
      const tag = item.enviado
        ? '<span class="status-badge sent">✓ Enviado</span>'
        : '<span class="status-badge pending">⏳ Pendente</span>';

      const details = item.enviado
        ? `<div class="admin-unit-details">
             <span><b>Responsável:</b> ${escapeHtml(item.responsavel || '—')}</span>
             <span><b>Telefone:</b> ${escapeHtml(item.telefone || '—')}</span>
             <span><b>Protocolo:</b> ${escapeHtml(item.protocolo || '—')}</span>
             <span><b>Financeiro:</b> ${escapeHtml(item.situacaoFinanceira || 'A CONFERIR')}</span>
             <span><b>Atualizado:</b> ${escapeHtml(formatDateTime(item.atualizadoEm))}</span>
             ${String(item.statusPedido || '').toUpperCase() === 'ALTERADO' ? '<span class="finance-status review">Pedido alterado</span>' : ''}
           </div>`
        : '<div class="admin-unit-details pending-text"><span>Nenhum pedido registrado neste trimestre.</span></div>';

      const inner = `
        <div class="admin-unit-main">
          <div class="admin-unit-name">${escapeHtml(item.nome)}</div>
          ${details}
        </div>
        <div class="admin-unit-side">
          ${tag}
          <span class="admin-unit-total">${item.enviado ? `${Number(item.total || 0)} exemplares` : '—'}</span>
          ${item.enviado && Number(item.valorTotal || 0) > 0 ? `<span class="admin-unit-value">${formatCurrency(item.valorTotal)}</span>` : ''}
          ${item.enviado ? '<span class="admin-unit-open">Ver pedido →</span>' : ''}
        </div>`;

      return item.enviado
        ? `<button class="admin-unit-row sent-row" type="button" data-admin-unit="${escapeHtml(item.id)}">${inner}</button>`
        : `<div class="admin-unit-row pending-row">${inner}</div>`;
    }).join('') || '<div class="pending-empty">Nenhum registro neste filtro.</div>';
  }

  function renderPendingList() {
    const data = state.admin.dashboard;
    if (!data) return;
    const pending = data.unidades.filter(unit => !unit.enviado);
    const container = el('adminPendingList');
    if (!pending.length) {
      container.innerHTML = '<div class="pending-empty">A Sede e todas as congregações já enviaram o pedido.</div>';
      el('copyPendingBtn').disabled = true;
      el('whatsappPendingBtn').classList.add('disabled');
      el('whatsappPendingBtn').setAttribute('aria-disabled', 'true');
      el('whatsappPendingBtn').href = '#';
      return;
    }
    container.innerHTML = pending.map(unit => `<span class="pending-chip">${escapeHtml(unit.nome)}</span>`).join('');
    if (data.periodo.atual) {
      el('copyPendingBtn').disabled = false;
      el('whatsappPendingBtn').classList.remove('disabled');
      el('whatsappPendingBtn').removeAttribute('aria-disabled');
    } else {
      el('copyPendingBtn').disabled = true;
      el('whatsappPendingBtn').classList.add('disabled');
      el('whatsappPendingBtn').setAttribute('aria-disabled', 'true');
      el('whatsappPendingBtn').href = '#';
    }
  }


  function renderAdminPricesEditor() {
    const data = state.admin.dashboard;
    if (!data) return;
    const prices = Array.isArray(data.precos) ? data.precos : [];
    const isCurrent = Boolean(data.periodo?.atual);
    const filled = prices.filter(item => item.valor != null).length;
    const body = el('adminPricesBody');
    const status = el('adminPricesEditorStatus');

    body.innerHTML = prices.map(item => {
      const value = item.valor == null ? '' : formatAdminPriceFromCents(Math.round(Number(item.valor) * 100));
      return `
        <tr>
          <td data-label="Produto"><strong>${escapeHtml(item.produto)}</strong></td>
          <td data-label="Categoria">${escapeHtml(item.categoria)}</td>
          <td data-label="Código Betel">${escapeHtml(item.codigo || '—')}</td>
          <td data-label="Valor unitário">
            <div class="price-input-wrap">
              <span>R$</span>
              <input class="admin-price-input" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off"
                data-price-id="${escapeHtml(item.id)}" value="${escapeHtml(value)}" placeholder="0,00" ${isCurrent ? '' : 'disabled'}>
            </div>
          </td>
        </tr>`;
    }).join('') || '<tr><td colspan="4">Nenhum produto disponível.</td></tr>';

    if (!isCurrent) {
      status.textContent = 'Histórico — somente leitura';
      status.className = 'price-status-chip complete';
    } else if (state.admin.pricesDirty) {
      status.textContent = 'Alterações não salvas';
      status.className = 'price-status-chip pending';
    } else {
      status.textContent = `${filled}/${prices.length} preços cadastrados`;
      status.className = `price-status-chip ${filled === prices.length && prices.length ? 'complete' : 'pending'}`;
    }

    el('adminSavePricesBtn').disabled = !isCurrent || !state.admin.pricesDirty;
    el('adminResetPricesBtn').disabled = !isCurrent || !state.admin.pricesDirty;
  }

  function handleAdminPriceInput(event) {
    if (!event.target.matches('.admin-price-input')) return;
    const input = event.target;
    const digits = String(input.value || '').replace(/\D/g, '');

    if (!digits) {
      input.value = '';
    } else {
      // Máscara monetária por centavos: 1550 -> 15,50.
      // Assim o tesoureiro digita somente números, sem vírgula ou ponto.
      const cents = Number(digits.slice(0, 11));
      input.value = formatAdminPriceFromCents(Number.isFinite(cents) ? cents : 0);
      window.requestAnimationFrame(() => {
        try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) {}
      });
    }

    input.classList.remove('invalid');
    state.admin.pricesDirty = true;
    el('adminPricesEditorStatus').textContent = 'Alterações não salvas';
    el('adminPricesEditorStatus').className = 'price-status-chip pending';
    el('adminSavePricesBtn').disabled = false;
    el('adminResetPricesBtn').disabled = false;
  }

  function formatAdminPriceFromCents(cents) {
    const safeCents = Math.max(0, Math.trunc(Number(cents) || 0));
    return (safeCents / 100).toFixed(2).replace('.', ',');
  }

  function parseAdminPrice(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return null;
    let normalized = raw.replace(/\s/g, '').replace(/^R\$/i, '');
    if (normalized.includes(',')) normalized = normalized.replace(/\./g, '').replace(',', '.');
    const number = Number(normalized);
    return Number.isFinite(number) && number >= 0 ? number : NaN;
  }

  async function saveAdminPrices() {
    const data = state.admin.dashboard;
    if (!data?.periodo?.atual || state.admin.isBusy) return;

    const inputs = $all('#adminPricesBody .admin-price-input');
    const precos = [];
    let invalid = false;
    inputs.forEach(input => {
      const value = parseAdminPrice(input.value);
      input.classList.toggle('invalid', Number.isNaN(value));
      if (Number.isNaN(value)) invalid = true;
      precos.push({ id: input.dataset.priceId, valor: Number.isNaN(value) ? null : value });
    });
    if (invalid) {
      toast('Revise os valores destacados e digite somente números.', true);
      return;
    }

    if (!window.confirm('Salvar os preços deste trimestre? Valores unitários já registrados nos pedidos serão preservados.')) return;

    const button = el('adminSavePricesBtn');
    const original = button.textContent;
    state.admin.isBusy = true;
    button.disabled = true;
    button.textContent = 'Salvando...';
    beginBusy('Salvando preços...');
    const requestId = createRequestId();

    try {
      const result = await apiRequest({
        action: 'adminSalvarPrecos',
        requestId,
        ano: data.periodo.ano,
        trimestre: data.periodo.trimestre,
        precos
      });
      if (!result?.ok) throw new Error(result?.message || 'Não foi possível salvar os preços.');
      state.admin.pricesDirty = false;
      state.admin.isBusy = false;
      await loadAdminDashboard();
      toast('Preços atualizados com sucesso.');
    } catch (error) {
      console.error(error);
      toast(error.message || 'Não foi possível salvar os preços.', true);
    } finally {
      endBusy();
      state.admin.isBusy = false;
      button.disabled = !state.admin.pricesDirty;
      if (button.textContent === 'Salvando...') button.textContent = original;
    }
  }

  function renderAdminSettings() {
    const data = state.admin.dashboard;
    if (!data) return;
    const isCurrent = Boolean(data.periodo?.atual);
    el('adminCurrentPeriodInput').value = `${ordinal(data.periodo.trimestre)} Trimestre de ${data.periodo.ano}`;
    el('adminDeadlineInput').value = data.periodo.dataLimite || '';
    el('adminDeadlineInput').disabled = !isCurrent;
    el('adminSaveDeadlineBtn').disabled = !isCurrent;
    el('adminSettingsHelp').textContent = isCurrent
      ? 'Defina ou altere o prazo de envio diretamente pelo painel.'
      : 'Períodos anteriores ficam disponíveis somente para consulta.';

    const nextBox = el('adminNextPeriodBox');
    const nextButton = el('adminStartNextPeriodBtn');
    if (isCurrent) {
      const next = getNextQuarter(data.periodo.ano, data.periodo.trimestre);
      el('adminNextPeriodLabel').textContent = `${ordinal(next.trimestre)} Trimestre de ${next.ano}`;
      nextBox.classList.remove('hidden');
      nextButton.disabled = false;
    } else {
      nextBox.classList.add('hidden');
      nextButton.disabled = true;
    }
    const rev=el('adminReversePeriodBtn'),help=el('adminReversePeriodHelp'),v=data.virada||{};
    rev.classList.toggle('hidden',!isCurrent||!v.reversivel);
    rev.disabled=!isCurrent||!v.reversivel||state.admin.isBusy;
    help.classList.toggle('hidden',!isCurrent||(!v.reversivel&&!v.motivo));
    help.textContent=v.reversivel?'Disponível enquanto não houver pedidos neste trimestre.':(v.motivo||'');
  }

  function getNextQuarter(ano, trimestre) {
    const t = Number(trimestre);
    const a = Number(ano);
    return t >= 4 ? { ano: a + 1, trimestre: 1 } : { ano: a, trimestre: t + 1 };
  }

  async function saveAdminDeadline() {
    const data = state.admin.dashboard;
    if (!data?.periodo?.atual || state.admin.isBusy) return;
    const dataLimite = el('adminDeadlineInput').value || '';
    const button = el('adminSaveDeadlineBtn');
    const original = button.textContent;
    state.admin.isBusy = true;
    button.disabled = true;
    button.textContent = 'Salvando...';
    beginBusy('Salvando prazo...');
    const requestId = createRequestId();

    try {
      const result = await apiRequest({
        action: 'adminSalvarConfiguracoes',
        requestId,
        ano: data.periodo.ano,
        trimestre: data.periodo.trimestre,
        dataLimite
      });
      if (!result?.ok) throw new Error(result?.message || 'Não foi possível salvar o prazo.');
      state.admin.isBusy = false;
      await loadAdminDashboard();
      toast(dataLimite ? 'Prazo atualizado com sucesso.' : 'Data-limite removida.');
    } catch (error) {
      console.error(error);
      toast(error.message || 'Não foi possível salvar o prazo.', true);
    } finally {
      endBusy();
      state.admin.isBusy = false;
      button.disabled = !state.admin.dashboard?.periodo?.atual;
      if (button.textContent === 'Salvando...') button.textContent = original;
    }
  }

  async function startAdminNextPeriod() {
    const data = state.admin.dashboard;
    if (!data?.periodo?.atual || state.admin.isBusy) return;
    if (state.admin.pricesDirty) {
      toast('Salve ou descarte as alterações de preços antes de iniciar o próximo trimestre.', true);
      return;
    }
    const next = getNextQuarter(data.periodo.ano, data.periodo.trimestre);
    const labelAtual = `${ordinal(data.periodo.trimestre)} Trimestre de ${data.periodo.ano}`;
    const labelNovo = `${ordinal(next.trimestre)} Trimestre de ${next.ano}`;
    const message = `Iniciar ${labelNovo}?\n\n${labelAtual} será preservado no Histórico. O próximo trimestre começará com pedidos fechados. Se houver preparativos preservados de uma virada revertida, serão recuperados. Confira os preços e o prazo antes de abrir os pedidos.`;
    if (!window.confirm(message)) return;
    const expected = `AVANCAR ${next.ano}T${next.trimestre}`;
    const typed = window.prompt(`Para confirmar, digite: ${expected}`);
    if (typed === null) return;
    if (typed.trim().toUpperCase() !== expected) {
      toast('Confirmação incorreta. Nenhuma virada foi realizada.', true);
      return;
    }

    const button = el('adminStartNextPeriodBtn');
    const original = button.textContent;
    state.admin.isBusy = true;
    button.disabled = true;
    button.textContent = 'Preparando...';
    el('adminReversePeriodBtn').disabled=true;
    beginBusy('Preparando próximo trimestre...');
    const requestId = createRequestId();

    try {
      const result = await apiRequest({
        action: 'adminIniciarProximoPeriodo',
        confirmacao: expected,
        requestId,
        ano: next.ano,
        trimestre: next.trimestre
      });
      if (!result?.ok) throw new Error(result?.message || 'Não foi possível iniciar o próximo trimestre.');
      state.admin.periodoSelecionado = `${next.ano}-${next.trimestre}`;
      state.admin.pricesDirty = false;
      state.admin.isBusy = false;
      await loadAdminDashboard();
      toast(`${labelNovo} preparado. Cadastre os preços e abra os pedidos quando estiver pronto.`);
    } catch (error) {
      console.error(error);
      toast(error.message || 'Não foi possível iniciar o próximo trimestre.', true);
    } finally {
      endBusy();
      state.admin.isBusy = false;
      button.disabled = !state.admin.dashboard?.periodo?.atual;
      if (button.textContent === 'Preparando...') button.textContent = original;
      el('adminReversePeriodBtn').disabled = !state.admin.dashboard?.virada?.reversivel;
    }
  }

  async function reverseAdminPeriod(){
    const data=state.admin.dashboard,p=data?.periodo,v=data?.virada;
    if(!p?.atual||!v?.reversivel||state.admin.isBusy)return;
    if(state.admin.pricesDirty){toast('Salve ou descarte as alterações de preços antes de reverter.',true);return;}
    const target=`${ordinal(v.anteriorTrimestre)} Trimestre de ${v.anteriorAno}`;
    if(!window.confirm(`Reverter a última virada e voltar para ${target}? Os pedidos ficarão fechados. Os preparativos do trimestre revertido serão guardados.`))return;
    const expected=`REVERTER ${p.ano}T${p.trimestre}`;
    const typed=window.prompt(`Para confirmar, digite: ${expected}`);
    if(typed===null)return;
    if(typed.trim().toUpperCase()!==expected){toast('Confirmação incorreta. Nenhuma alteração realizada.',true);return;}
    const button=el('adminReversePeriodBtn'),next=el('adminStartNextPeriodBtn');
    state.admin.isBusy=true;button.disabled=true;next.disabled=true;
    beginBusy('Revertendo última virada...');
    try{
      const r=await apiRequest({action:'adminReverterUltimaVirada',ano:p.ano,trimestre:p.trimestre,confirmacao:expected,requestId:createRequestId()});
      if(!r?.ok)throw new Error(r?.message||'Não foi possível reverter.');
      state.admin.periodoSelecionado=`${r.ano}-${r.trimestre}`;
      state.admin.pricesDirty=false;state.admin.isBusy=false;
      await loadAdminDashboard();
      toast('Virada revertida. Confira o prazo antes de reabrir os pedidos.');
    }catch(error){toast(error.message||'Não foi possível reverter.',true);}
    finally{endBusy();state.admin.isBusy=false;button.disabled=!state.admin.dashboard?.virada?.reversivel;next.disabled=!state.admin.dashboard?.periodo?.atual;}
  }

  function renderAdminFinancialSummary() {
    const data = state.admin.dashboard;
    if (!data) return;
    const financeiro = data.financeiro || { linhas: [], precosCadastrados: 0, totalProdutos: 0, totalCalculado: 0, totalConferido: 0 };
    const cadastrados = Number(financeiro.precosCadastrados || 0);
    const totalProdutos = Number(financeiro.totalProdutos || 0);
    const completos = totalProdutos > 0 && cadastrados === totalProdutos;

    const statusChip = el('adminPriceStatus');
    if (data.periodo?.atual) {
      statusChip.textContent = totalProdutos
        ? `${cadastrados}/${totalProdutos} preços cadastrados`
        : 'Preços não preparados';
      statusChip.classList.toggle('complete', completos);
      statusChip.classList.toggle('pending', !completos);
      el('adminFinanceHelp').textContent = 'Confira os valores de cada pedido antes de registrar recebimentos. Use Ver pedido para visualizar o histórico, registrar pagamentos ou estornos.';
    } else {
      statusChip.textContent = 'Histórico do trimestre';
      statusChip.classList.add('complete');
      statusChip.classList.remove('pending');
      el('adminFinanceHelp').textContent = 'Pedidos antigos permanecem somente para consulta; recebimentos e estornos podem ser registrados no trimestre selecionado.';
    }

    el('adminFinancialCalculated').textContent = formatCurrency(financeiro.totalCalculado || 0);
    el('adminFinancialConfirmed').textContent = formatCurrency(financeiro.totalConferido || 0);
    el('paymentTotal').textContent=financeiro.totalPago==null?'—':formatCurrency(financeiro.totalPago);
    el('paymentBalance').textContent=financeiro.saldoConferido==null?'—':formatCurrency(financeiro.saldoConferido);
    el('paymentCredit').textContent=financeiro.creditoTotal==null?'—':formatCurrency(financeiro.creditoTotal);
    el('paymentSettled').textContent=financeiro.quitados==null?'—':String(financeiro.quitados);
    renderPaymentRows();
  }

  // V1.5.0 — recebimentos confirmados pela tesouraria, separados da conferência.
  const PAY_LABELS={PIX:'PIX',DINHEIRO:'Dinheiro',TRANSFERENCIA:'Transferência',CARTAO:'Cartão',OUTRO:'Outra forma'};
  const PAY_STATES={'AGUARDANDO CONFERENCIA':'A conferir',QUITADO:'Quitado',PARCIAL:'Parcial',PENDENTE:'Pendente',CREDITO:'Pago a mais'};
  const pendingPaymentRequests=new Map();
  function paymentElement(tag,cls,text){
    const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=text;return x;
  }
  function paymentToday(){
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    const get=t=>parts.find(x=>x.type===t).value;
    return get('year')+'-'+get('month')+'-'+get('day');
  }
  function paymentCents(value){
    const v=String(value).trim();if(!/^\d{1,12}(?:[,.]\d{1,2})?$/.test(v))return null;
    const [a,b='']=v.replace(',','.').split('.'),c=Number(a)*100+Number((b+'00').slice(0,2));
    return Number.isSafeInteger(c)&&c>0?c:null;
  }
  function paymentState(s){return PAY_STATES[s]||'Sem pedido';}
  function paymentTone(s){return s==='QUITADO'?'pay-good':['PARCIAL','CREDITO'].includes(s)?'pay-partial':s==='PENDENTE'?'pay-due':'pay-neutral';}
  function paymentAmount(n){return n==null?'—':formatCurrency(n);}
  function paymentButton(label,cls,fn){const b=paymentElement('button','btn '+cls+' compact',label);b.type='button';b.onclick=fn;return b;}
  function paymentPanel(order,admin=false){
    const box=paymentElement('section','pay-panel'),p=order.pagamentos;
    box.append(paymentElement('h3','','Controle de pagamentos'));
    if(!p){box.append(paymentElement('p','muted','Módulo de recebimentos indisponível. Atualize o sistema.'));return box;}
    const badge=paymentElement('span','pay-badge '+paymentTone(p.situacao),paymentState(p.situacao));box.append(badge);
    const metrics=paymentElement('div','pay-metrics');
    for(const [label,val] of [['Valor do pedido',order.valorTotal],['Total recebido',p.valorPago],[p.credito>0?'Valor pago a mais':'Saldo a pagar',p.conferido?(p.credito>0?p.credito:p.saldo):null]]){
      const m=paymentElement('div','pay-metric');m.append(paymentElement('small','',label),paymentElement('strong','',paymentAmount(val)));metrics.append(m);
    }
    box.append(metrics);
    if(!p.conferido)box.append(paymentElement('p','muted','Aguardando a conferência dos valores pela tesouraria.'));
    if(p.conferido&&order.valorTotal>0){
      const progress=paymentElement('progress','pay-progress');progress.max=100;progress.value=Math.min(100,Math.round(100*p.valorPago/order.valorTotal));progress.setAttribute('aria-label','Percentual pago');box.append(progress);
    }
    const list=paymentElement('div','pay-records');list.append(paymentElement('h4','','Histórico de pagamentos'));
    const current=p.historico.filter(h=>!h.estornado&&h.tipo!=='ESTORNO');
    if(!current.length)list.append(paymentElement('p','muted','Nenhum pagamento registrado.'));
    for(const h of [...current].reverse()){
      const row=paymentElement('div','pay-record'),title=paymentElement('strong','', (h.tipo==='ESTORNO'?'Estorno — ':'')+paymentAmount(h.valor));
      row.append(title,paymentElement('p','',formatDate(h.data)+' • '+(PAY_LABELS[h.forma]||h.forma)+(h.estornado?' • Estornado':'')));
      row.append(paymentElement('small','muted','Registrado em '+formatDateTime(h.registradoEm)));
      if(admin){
        if(h.registradoPor)row.append(paymentElement('p','muted','Por: '+h.registradoPor));
        if(h.referencia)row.append(paymentElement('p','','Referência: '+h.referencia));
        if(h.observacao)row.append(paymentElement('p','','Observação: '+h.observacao));
        if(['RECEBIMENTO','CORRECAO'].includes(h.tipo)){
          const edit=paymentButton('Corrigir pagamento','secondary',()=>{
            if(state.admin.isBusy)return;
            const form=paymentForm(order,h);
            row.replaceChildren(form);
          });row.append(edit);
        }
      }
      list.append(row);
    }
    box.append(list);
    if(admin&&p.podeRegistrar)box.append(paymentForm(order));
    return box;
  }
  function paymentForm(order,h=null){
      const p=order.pagamentos,form=paymentElement('form','pay-form');
      form.append(paymentElement('h4','',h?'Corrigir pagamento':'Registrar pagamento'));
      function field(label,input){const l=paymentElement('label','');l.append(paymentElement('span','',label),input);form.append(l);return input;}
      const value=field('Valor recebido (R$)',paymentElement('input',''));value.type='text';value.inputMode='decimal';value.placeholder='Ex.: 300,00';value.value=Number(h?h.valor:p.saldo).toFixed(2).replace('.',',');value.required=true;value.maxLength=16;
      const date=field('Data do pagamento',paymentElement('input',''));date.type='date';date.value=h?h.data:paymentToday();date.max=paymentToday();date.min='2000-01-01';date.required=true;
      const method=field('Forma de pagamento',paymentElement('select',''));method.required=true;method.append(new Option('Selecione',''));for(const k of Object.keys(PAY_LABELS))method.append(new Option(PAY_LABELS[k],k));if(h)method.value=h.forma;
      const ref=field('Referência do comprovante (opcional)',paymentElement('input',''));ref.maxLength=150;ref.value=h?.referencia||'';
      const obs=field('Observação (opcional)',paymentElement('textarea',''));obs.maxLength=500;obs.rows=2;obs.value=h?.observacao||'';
      const submit=paymentElement('button','btn primary',h?'Salvar alteração':'Registrar pagamento');submit.type='submit';form.append(submit);
      if(h){
        form.append(paymentButton('Voltar','secondary',()=>el('adminOrderPayments').replaceChildren(paymentPanel(order,true))));
        form.append(paymentButton('Cancelar pagamento','secondary',()=>{
          if(state.admin.isBusy||!window.confirm('Cancelar este registro de pagamento de '+paymentAmount(h.valor)+'? Isso não devolve dinheiro.'))return;
          void submitPayment(order,{action:'adminEstornarRecebimento',recebimentoId:h.id});
        }));
      }
      form.addEventListener('submit',async e=>{
        e.preventDefault();if(state.admin.isBusy)return;
        const c=paymentCents(value.value),max=h?Math.round((h.valor+p.saldo)*100):Math.round(p.saldo*100);
        if(c===null||c>max){toast('Confira o valor do pagamento.',true);return;}
        submit.disabled=true;
        try{await submitPayment(order,{action:h?'adminCorrigirRecebimento':'adminRegistrarRecebimento',...(h?{recebimentoId:h.id}:{}),centavos:c,data:date.value,forma:method.value,referencia:ref.value.trim(),observacao:obs.value.trim()});}
        finally{submit.disabled=false;}
      });
      return form;
  }
  async function submitPayment(order,data){
    if(!isAdmin()||state.admin.isBusy||state.admin.currentOrder!==order)return;
    const q={...data,ano:order.ano,trimestre:order.trimestre,unidadeId:order.unidadeId,protocolo:order.protocolo};
    const fingerprint=JSON.stringify(q);
    const requestId=pendingPaymentRequests.get(fingerprint)||createRequestId();pendingPaymentRequests.set(fingerprint,requestId);
    state.admin.isBusy=true;beginBusy('Registrando operação financeira...');
    try{
      const r=await apiRequest({...q,requestId});
      if(!r?.ok)throw Error(r?.message||'Não foi possível confirmar a operação.');
      pendingPaymentRequests.delete(fingerprint);
      const stillOpen=state.admin.currentOrder===order;
      state.admin.isBusy=false;
      await loadAdminDashboard();
      if(stillOpen&&state.boot&&isAdmin()&&state.admin.currentOrder===order)await openAdminOrder(order.unidadeId);
      toast(data.action==='adminRegistrarRecebimento'?'Pagamento registrado.':data.action==='adminCorrigirRecebimento'?'Pagamento corrigido.':data.action==='adminEditarPedido'?'Pedido atualizado.':'Pagamento cancelado.');
    }catch(e){toast((e.message||'Não foi possível confirmar a operação.')+' Consulte o histórico antes de repetir.',true);}
    finally{state.admin.isBusy=false;endBusy();}
  }
  function paymentFilterRows(){
    const rows=state.admin.dashboard?.financeiro?.linhas||[],filter=el('paymentFilter').value;
    return rows.filter(x=>filter==='TODOS'||(filter==='SEM_PEDIDO'? !x.pagamento:x.pagamento?.situacao===filter));
  }
  function renderPaymentRows(){
    const target=el('adminFinanceBody');target.replaceChildren();
    for(const x of paymentFilterRows()){
      const pr=x.pagamento,tr=paymentElement('tr','');
      for(const value of [x.nome,x.exemplares||'—',paymentAmount(x.valor),paymentAmount(pr?.valorPago),pr?.conferido?(pr.credito>0?'Crédito: '+paymentAmount(pr.credito):paymentAmount(pr.saldo)):'—']){
        tr.append(paymentElement('td','',String(value)));
      }
      const status=paymentElement('td','');status.append(paymentElement('span','pay-badge '+paymentTone(pr?.situacao),paymentState(pr?.situacao)));tr.append(status);
      const cell=paymentElement('td','');if(x.protocolo)cell.append(paymentButton('Ver pedido','secondary',()=>{if(!state.admin.isBusy)void openAdminOrder(x.unidadeId);}));else cell.textContent='—';tr.append(cell);target.append(tr);
    }
    if(!target.children.length){const row=paymentElement('tr',''),cell=paymentElement('td','','Nenhum registro para este filtro.');cell.colSpan=7;row.append(cell);target.append(row);}
  }
  function paymentExport(kind){
    if(!isAdmin()||!state.admin.dashboard)return;
    const p=state.admin.dashboard.periodo,rs=paymentFilterRows(),suffix=p.ano+'T'+p.trimestre;
    const header=['Congregação','Protocolo','Exemplares','Valor do pedido','Recebido','Saldo / crédito','Situação'];
    const rows=rs.map(x=>[x.nome,x.protocolo,x.exemplares,paymentAmount(x.valor),paymentAmount(x.pagamento?.valorPago),x.pagamento?.conferido?(x.pagamento.credito>0?'Crédito: '+paymentAmount(x.pagamento.credito):paymentAmount(x.pagamento.saldo)):'—',paymentState(x.pagamento?.situacao)]);
    if(kind==='csv'){
      // CSV UTF-8 compatível com Excel; protege conteúdo interpretado como fórmula.
      const field=v=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
      downloadBlob(new Blob(['\uFEFF'+[header,...rows].map(r=>r.map(field).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}),'Recebimentos_'+suffix+'.csv');
      return;
    }
    if(!window.jspdf?.jsPDF){toast('Gerador de PDF indisponível.',true);return;}
    const doc=new window.jspdf.jsPDF({orientation:'landscape',unit:'mm',format:'a4'});
    const cols=[{x:12,w:50},{x:65,w:54},{x:122,w:18},{x:144,w:29},{x:176,w:29},{x:208,w:35},{x:246,w:39}];
    let y=0;
    function head(){doc.setFontSize(17);doc.setTextColor(18,64,81);doc.text('Recebimentos EBD — AD Viçosa',12,15);doc.setFontSize(10);doc.text(p.trimestre+'º trimestre de '+p.ano+' | Filtro: '+(el('paymentFilter').selectedOptions[0]?.textContent||'Todos'),12,23);doc.setFontSize(9);header.forEach((s,i)=>doc.text(s,cols[i].x,34));doc.line(12,37,285,37);y=44;}
    head();doc.setTextColor(30,50,60);
    rows.forEach(r=>{const lines=r.map((v,i)=>doc.splitTextToSize(String(v),cols[i].w));const h=Math.max(...lines.map(x=>x.length))*5+3;if(y+h>190){doc.addPage();head();}lines.forEach((v,i)=>doc.text(v,cols[i].x,y));y+=h;});
    doc.save('Recebimentos_'+suffix+'.pdf');
  }

  function renderAdminBetelSummary() {
    const data = state.admin.dashboard;
    if (!data) return;
    el('adminBetelBody').innerHTML = data.resumoBetel.map(item => {
      const qtd = Number(item.quantidade || 0);
      return `
        <tr>
          <td>${escapeHtml(item.produto)}</td>
          <td>${escapeHtml(item.categoria)}</td>
          <td>${escapeHtml(item.codigo || '—')}</td>
          <td class="${qtd > 0 ? 'positive' : 'zero'}">${qtd}</td>
        </tr>`;
    }).join('');
    el('adminBetelTotal').textContent = String(data.metricas.exemplares || 0);
  }

  async function openAdminOrder(unitId) {
    if (!isAdmin()) return;
    beginBusy('Carregando pedido...');
    try {
      const p = state.admin.dashboard?.periodo;
      const result = await apiRead('adminPedido', {
        unidadeId: unitId,
        ano: p?.ano,
        trimestre: p?.trimestre
      }, 10000);
      if (!result?.ok) {
        if (result?.code === 'ADMIN_SESSION_INVALID') {
          showLogin('Sua sessão administrativa expirou. Entre novamente.');
          return;
        }
        throw new Error(result?.message || 'Não foi possível abrir o pedido.');
      }
      const order = result.pedido;
      if (!order) {
        toast('Esta Sede ou congregação não possui pedido no período selecionado.', true);
        return;
      }

      state.admin.currentOrder = order;
      el('adminOrderModalTitle').textContent = order.unidade;
      el('adminOrderMeta').innerHTML = `
        <div><span>Protocolo</span><strong>${escapeHtml(order.protocolo)}</strong></div>
        <div><span>Responsável</span><strong>${escapeHtml(order.responsavel || '—')}</strong></div>
        <div><span>Telefone</span><strong>${escapeHtml(order.telefone || '—')}</strong></div>
        <div><span>Período</span><strong>${ordinal(order.trimestre)} Trimestre de ${order.ano}</strong></div>
        <div><span>Exemplares</span><strong>${Number(order.total || 0)}</strong></div>
        <div><span>Situação do pedido</span><strong>${String(order.statusPedido || '').toUpperCase() === 'ALTERADO' ? 'Pedido alterado' : 'Pedido enviado'}</strong></div>
        <div><span>Atualizado em</span><strong>${escapeHtml(formatDateTime(order.atualizadoEm))}</strong></div>`;
      el('adminOrderItems').innerHTML = order.itens.map(item => `
        <tr>
          <td>${escapeHtml(item.produto)}</td>
          <td>${escapeHtml(item.codigo || '—')}</td>
          <td class="positive">${Number(item.quantidade || 0)}</td>
          <td>${item.valorUnitario == null ? '—' : formatCurrency(item.valorUnitario)}</td>
          <td class="${item.subtotal == null ? 'zero' : 'positive'}">${item.subtotal == null ? '—' : formatCurrency(item.subtotal)}</td>
        </tr>`).join('');
      el('adminOrderFinancialTotal').textContent = order.valorTotal == null ? '—' : formatCurrency(order.valorTotal);
      el('adminVisibleTotal').textContent=el('adminOrderFinancialTotal').textContent;
      el('adminEditOrderForm').replaceChildren();
      el('adminEditOrderBtn').classList.toggle('hidden',!order.periodoAtual);
      el('adminEditOrderBtn').onclick=()=>renderOrderEditor(order);
      renderAdminOrderFinancialStatus(order);
      configureAdminOrderFinancialActions(order);
      el('adminOrderPayments').replaceChildren(paymentPanel(order,true));
      el('adminOrderModal').classList.remove('hidden');
      document.body.style.overflow = 'hidden';
    } catch (error) {
      console.error(error);
      toast(error.message || 'Não foi possível abrir os detalhes.', true);
    } finally {
      endBusy();
    }
  }

  function renderOrderEditor(order){
    if(!order.periodoAtual||state.admin.isBusy||state.admin.currentOrder!==order)return;
    const root=el('adminEditOrderForm'),old=new Map(order.itens.map(i=>[i.produtoId,i]));
    const products=new Map((state.admin.dashboard?.precos||[]).map(x=>[x.id,x]));
    for(const i of order.itens)if(!products.has(i.produtoId))products.set(i.produtoId,{id:i.produtoId,produto:i.produto,valor:i.valorUnitario});
    const form=paymentElement('form','order-editor'),inputs=[];
    form.append(paymentElement('h3','','Editar quantidades'));
    for(const x of products.values()){
      const prior=old.get(x.id),price=prior?.precoFixado?prior.valorUnitario:x.valor;
      const row=paymentElement('label','order-edit-row'),info=paymentElement('span','');
      info.append(paymentElement('strong','',x.produto),paymentElement('small','',priceText(price)));
      const input=paymentElement('input','');input.type='number';input.min='0';input.max='9999';input.step='1';input.required=true;input.value=String(prior?.quantidade||0);input.setAttribute('aria-label','Quantidade de '+x.produto);
      row.append(info,input);form.append(row);inputs.push({input,id:x.id,price:price??null});
    }
    const summary=paymentElement('strong','order-edit-total');
    const refresh=()=>{const selected=inputs.filter(x=>Number(x.input.value)>0);const qty=selected.reduce((n,x)=>n+Number(x.input.value),0);const amount=selected.some(x=>x.price===null)?null:selected.reduce((n,x)=>n+Math.round(x.price*100)*Number(x.input.value),0)/100;summary.textContent=qty+' exemplares • Total: '+totalPriceText(amount)+(amount!==null&&amount<order.pagamentos.valorPago?' • Pago a mais: '+formatCurrency(order.pagamentos.valorPago-amount):'');};
    form.addEventListener('input',refresh);refresh();form.append(summary);
    const save=paymentElement('button','btn primary','Salvar pedido');save.type='submit';form.append(save,paymentButton('Voltar','secondary',()=>root.replaceChildren()));
    form.addEventListener('submit',async e=>{e.preventDefault();if(state.admin.isBusy)return;const itens=inputs.filter(x=>Number(x.input.value)>0).map(x=>({produtoId:x.id,quantidade:Number(x.input.value),valorEsperado:x.price}));if(!itens.length){toast('Selecione pelo menos uma revista.',true);return;}save.disabled=true;try{await submitPayment(order,{action:'adminEditarPedido',revisaoPedido:order.revisaoPedido,itens});}finally{save.disabled=false;}});
    root.replaceChildren(form);
  }
  function closeAdminOrderModal() {
    const modal = el('adminOrderModal');
    if (modal) modal.classList.add('hidden');
    state.admin.currentOrder = null;
    el('adminOrderPayments').replaceChildren();
    document.body.style.overflow = '';
  }


  function buildAdminOrderPdfData(order) {
    if (!order) return null;
    return {
      protocolo: order.protocolo,
      unidade: order.unidade,
      periodo: `${ordinal(order.trimestre)} Trimestre de ${order.ano}`,
      responsavel: order.responsavel || '—',
      telefone: order.telefone || '',
      itens: (order.itens || []).map(item => ({ nome: item.produto, quantidade: Number(item.quantidade || 0), valorUnitario:item.valorUnitario,subtotal:item.subtotal })).filter(item => item.quantidade > 0),
      total: Number(order.total || 0),
      valorTotal: order.valorTotal,
      atualizado: String(order.statusPedido || '').toUpperCase() === 'ALTERADO'
    };
  }

  function buildAdminOrderCopyMessage(order) {
    const data = buildAdminOrderPdfData(order);
    if (!data) return '';
    const local = String(data.unidade || '').trim().toLowerCase() === 'sede' ? 'da Sede' : `da Congregação ${data.unidade}`;
    return [
      'A Paz do Senhor!',
      '',
      `Segue uma cópia do pedido das revistas do ${data.periodo} ${local}.`,
      `Responsável: ${data.responsavel}`,
      `Protocolo: ${data.protocolo}`,
      `Valor total: ${totalPriceText(data.valorTotal)}`,
      '',
      'O pedido completo segue em PDF anexo.'
    ].join('\n');
  }

  async function shareAdminOrderPdf() {
    const order = state.admin.currentOrder;
    if (!order) return;
    const button = el('adminShareOrderPdfBtn');
    const original = button.textContent;
    button.disabled = true;
    button.textContent = 'Gerando PDF...';
    beginBusy('Gerando PDF...');
    try {
      const data = buildAdminOrderPdfData(order);
      const blob = await generateOrderPdf(data);
      const filename = buildOrderPdfFilename(data);
      const file = new File([blob], filename, { type: 'application/pdf' });
      const text = buildAdminOrderCopyMessage(order);
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: `Pedido de Revistas EBD - ${data.unidade}`, text, files: [file] });
        return;
      }
      downloadBlob(blob, filename);
      const number = normalizeWhatsAppNumber(order.telefone);
      const whatsappUrl = number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
      window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
      toast('O PDF foi baixado. No WhatsApp, anexe o arquivo à mensagem aberta para o responsável.');
    } catch (error) {
      if (error?.name === 'AbortError') return;
      console.error(error);
      toast('Não foi possível gerar ou compartilhar a cópia do pedido.', true);
    } finally {
      endBusy();
      button.disabled = false;
      button.textContent = original;
    }
  }

  async function downloadAdminOrderPdf() {
    const order = state.admin.currentOrder;
    if (!order) return;
    const button = el('adminDownloadOrderPdfBtn');
    const original = button.textContent;
    button.disabled = true;
    button.textContent = 'Gerando PDF...';
    beginBusy('Gerando PDF...');
    try {
      const data = buildAdminOrderPdfData(order);
      const blob = await generateOrderPdf(data);
      downloadBlob(blob, buildOrderPdfFilename(data));
      toast('PDF do pedido baixado.');
    } catch (error) {
      console.error(error);
      toast('Não foi possível gerar o PDF do pedido.', true);
    } finally {
      endBusy();
      button.disabled = false;
      button.textContent = original;
    }
  }

  function renderAdminOrderFinancialStatus(order) {
    const container = el('adminOrderFinancialStatus');
    const status = String(order.situacaoFinanceira || 'A CONFERIR').toUpperCase();
    const missing = Array.isArray(order.itensSemPreco) ? order.itensSemPreco : [];
    let title = status;
    let message = '';

    if (!order.precosCompletos) {
      title = 'PREÇOS PENDENTES';
      message = `Cadastre os preços pendentes no painel: ${missing.join(', ')}.`;
    } else if (status === 'COMPROVANTE ENVIADO') {
      message = order.comprovanteEnviadoEm
        ? `Demonstrativo marcado como enviado em ${formatDateTime(order.comprovanteEnviadoEm)}.`
        : 'Demonstrativo marcado como enviado.';
    } else if (status === 'CONFERIDO') {
      message = order.conferidoEm
        ? `Valores conferidos em ${formatDateTime(order.conferidoEm)}.`
        : 'Valores conferidos pela Tesouraria.';
    } else {
      message = 'Os preços já registrados são preservados. Clique em “Conferir valores” para fixar o demonstrativo.';
    }

    container.className = `financial-status-card ${financialStatusClass(title)}`;
    container.innerHTML = `<strong>${escapeHtml(title)}</strong><span>${escapeHtml(message)}</span>`;
  }

  function configureAdminOrderFinancialActions(order) {
    const isCurrent = Boolean(order.periodoAtual);
    const status = String(order.situacaoFinanceira || 'A CONFERIR').toUpperCase();
    const confirmed = ['CONFERIDO', 'COMPROVANTE ENVIADO'].includes(status);

    const confirmBtn = el('adminConfirmFinancialBtn');
    confirmBtn.classList.toggle('hidden', !isCurrent);
    confirmBtn.disabled = !isCurrent || !order.precosCompletos;
    confirmBtn.textContent = confirmed ? 'Reconferir valores' : 'Conferir valores';

    const whatsapp = el('adminOrderWhatsappBtn');
    whatsapp.classList.toggle('disabled', !confirmed);
    whatsapp.setAttribute('aria-disabled', confirmed ? 'false' : 'true');
    whatsapp.href = confirmed ? buildFinancialWhatsAppUrl(order) : '#';

    const sentBtn = el('adminMarkSentBtn');
    sentBtn.classList.toggle('hidden', !isCurrent);
    sentBtn.disabled = !isCurrent || !confirmed || status === 'COMPROVANTE ENVIADO';
    sentBtn.textContent = status === 'COMPROVANTE ENVIADO' ? 'Comprovante enviado ✓' : 'Marcar como enviado';
  }

  async function confirmAdminOrderFinancial() {
    const order = state.admin.currentOrder;
    if (!order || state.admin.isBusy) return;
    if (!order.periodoAtual) {
      toast('O histórico é somente para consulta.', true);
      return;
    }
    if (!order.precosCompletos) {
      toast('Cadastre os preços pendentes no painel antes de conferir.', true);
      return;
    }
    if (!window.confirm(`Conferir e fixar os valores do pedido de ${order.unidade}?`)) return;

    state.admin.isBusy = true;
    const button = el('adminConfirmFinancialBtn');
    const original = button.textContent;
    button.disabled = true;
    button.textContent = 'Conferindo...';
    beginBusy('Conferindo valores...');
    const requestId = createRequestId();

    try {
      const result = await apiRequest({
        action: 'adminConferirPedido',
        requestId,
        unidadeId: order.unidadeId,
        ano: order.ano,
        trimestre: order.trimestre
      });
      if (!result?.ok) throw new Error(result?.message || 'Não foi possível conferir os valores.');

      const unitId = order.unidadeId;
      state.admin.isBusy = false;
      await loadAdminDashboard();
      await openAdminOrder(unitId);
      toast(`Pedido conferido: ${formatCurrency(result.valorTotal || 0)}.`);
    } catch (error) {
      console.error(error);
      toast(error.message || 'Não foi possível conferir os valores.', true);
    } finally {
      endBusy();
      state.admin.isBusy = false;
      button.disabled = false;
      if (button.textContent === 'Conferindo...') button.textContent = original;
    }
  }

  function buildFinancialMessage(order) {
    if (!order) return '';
    const status = String(order.situacaoFinanceira || '').toUpperCase();
    if (!['CONFERIDO', 'COMPROVANTE ENVIADO'].includes(status)) return '';

    const lines = [
      'PEDIDOS DE REVISTAS EBD — AD VIÇOSA',
      'DEMONSTRATIVO DO PEDIDO',
      '',
      `Sede / Congregação: ${order.unidade}`,
      `Protocolo: ${order.protocolo}`,
      `Período: ${ordinal(order.trimestre)} Trimestre de ${order.ano}`,
      '',
      'Itens:'
    ];

    (order.itens || []).forEach(item => {
      lines.push(`${Number(item.quantidade || 0)} × ${item.produto} — ${formatCurrency(item.valorUnitario || 0)} = ${formatCurrency(item.subtotal || 0)}`);
    });

    lines.push(
      '',
      `TOTAL DO PEDIDO: ${formatCurrency(order.valorTotal || 0)}`,
      '',
      'Pedido conferido pela Tesouraria da EBD.',
      'Documento de conferência — não fiscal.'
    );
    return lines.join('\n');
  }

  function buildFinancialWhatsAppUrl(order) {
    const message = buildFinancialMessage(order);
    if (!message) return '#';
    const number = normalizeWhatsAppNumber(order.telefone);
    return number
      ? `https://wa.me/${number}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;
  }

  function prepareOrderFinancialWhatsApp(event) {
    const order = state.admin.currentOrder;
    const message = buildFinancialMessage(order);
    if (!message) {
      event.preventDefault();
      toast('Confira os valores antes de gerar o demonstrativo.', true);
      return;
    }
    el('adminOrderWhatsappBtn').href = buildFinancialWhatsAppUrl(order);
  }

  async function markAdminOrderSent() {
    const order = state.admin.currentOrder;
    if (!order || state.admin.isBusy || !order.periodoAtual) return;
    if (!window.confirm(`Marcar o demonstrativo de ${order.unidade} como enviado?`)) return;

    state.admin.isBusy = true;
    const button = el('adminMarkSentBtn');
    const original = button.textContent;
    button.disabled = true;
    button.textContent = 'Salvando...';
    beginBusy('Atualizando pedido...');
    const requestId = createRequestId();

    try {
      const result = await apiRequest({
        action: 'adminMarcarComprovanteEnviado',
        requestId,
        unidadeId: order.unidadeId,
        ano: order.ano,
        trimestre: order.trimestre
      });
      if (!result?.ok) throw new Error(result?.message || 'Não foi possível atualizar a situação.');

      const unitId = order.unidadeId;
      state.admin.isBusy = false;
      await loadAdminDashboard();
      await openAdminOrder(unitId);
      toast('Demonstrativo marcado como enviado.');
    } catch (error) {
      console.error(error);
      toast(error.message || 'Não foi possível atualizar a situação.', true);
    } finally {
      endBusy();
      state.admin.isBusy = false;
      button.disabled = false;
      if (button.textContent === 'Salvando...') button.textContent = original;
    }
  }

  function buildPendingMessage() {
    const data = state.admin.dashboard;
    if (!data || !data.periodo?.atual) return '';
    const pending = data.unidades.filter(item => !item.enviado).map(item => item.nome);
    if (!pending.length) return '';

    const periodo = `${ordinal(data.periodo.trimestre)} Trimestre de ${data.periodo.ano}`;
    const deadline = data.periodo.dataLimite ? ` O prazo é ${formatDate(data.periodo.dataLimite)}.` : '';
    return [
      'PEDIDOS DE REVISTAS EBD',
      '',
      `Prezados responsáveis pela EBD, ainda não identificamos o envio do pedido de revistas do ${periodo}.${deadline}`,
      '',
      'Sede / Congregações pendentes:',
      ...pending.map(name => `• ${name}`),
      '',
      'Pedimos a gentileza de realizar o pedido dentro do prazo estabelecido.'
    ].join('\n');
  }

  async function copyPendingMessage() {
    const message = buildPendingMessage();
    if (!message) {
      toast('Não há pedidos pendentes.');
      return;
    }

    try {
      await copyText(message);
      toast('Mensagem de cobrança copiada.');
    } catch (error) {
      console.error(error);
      toast('Não foi possível copiar a mensagem.', true);
    }
  }

  function preparePendingWhatsApp(event) {
    const message = buildPendingMessage();
    if (!message) {
      event.preventDefault();
      toast('Não há pedidos pendentes.');
      return;
    }
    el('whatsappPendingBtn').href = `https://wa.me/?text=${encodeURIComponent(message)}`;
  }

  async function toggleOrdersStatus() {
    const data = state.admin.dashboard;
    if (!data || state.admin.isBusy || !data.periodo?.atual) return;
    const nextOpen = el('toggleOrdersBtn').dataset.nextOpen === 'true';
    const verb = nextOpen ? 'abrir' : 'fechar';
    if (!window.confirm(`Deseja realmente ${verb} os pedidos do período atual?`)) return;

    state.admin.isBusy = true;
    const button = el('toggleOrdersBtn');
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Atualizando...';
    beginBusy(nextOpen ? 'Abrindo pedidos...' : 'Fechando pedidos...');
    const requestId = createRequestId();

    try {
      const result = await apiRequest({
        action: 'adminAlterarPedidos',
        requestId,
        aberto: nextOpen
      });
      if (!result?.ok) throw new Error(result?.message || 'Não foi possível alterar o período.');
      state.admin.isBusy = false;
      await loadAdminDashboard();
      toast(nextOpen ? 'Pedidos abertos com sucesso.' : 'Pedidos fechados com sucesso.');
    } catch (error) {
      console.error(error);
      toast(error.message || 'Não foi possível alterar o período.', true);
    } finally {
      endBusy();
      state.admin.isBusy = false;
      button.disabled = false;
      if (button.textContent === 'Atualizando...') button.textContent = originalText;
    }
  }

  function adminLogout(){return logout();}
  async function copyText(text) {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) throw new Error('Falha ao copiar.');
  }


  function formatCurrency(value) {
    const number = Number(value || 0);
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL'
    }).format(Number.isFinite(number) ? number : 0);
  }

  function normalizeWhatsAppNumber(value) {
    let digits = String(value || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('55') && digits.length >= 12) return digits;
    if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
    return digits;
  }

  function financialStatusClass(value) {
    const status = String(value || '').toUpperCase();
    if (status === 'COMPROVANTE ENVIADO') return 'sent';
    if (status === 'CONFERIDO') return 'confirmed';
    if (status === 'A CONFERIR') return 'review';
    if (status === 'PREÇOS PENDENTES') return 'missing';
    if (status === 'PENDENTE') return 'pending';
    return 'neutral';
  }

  function formatDateTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short'
    }).format(date);
  }

  function beginBusy(message = 'Carregando informações...') {
    const overlay = el('busyOverlay');
    const label = el('busyMessage');
    if (!overlay || !label) return;

    busyDepth += 1;
    label.textContent = message;
    document.querySelector('main')?.setAttribute('aria-busy', 'true');

    if (busyDepth === 1) {
      clearTimeout(busyTimer);
      busyTimer = window.setTimeout(() => {
        overlay.classList.remove('hidden');
        document.body.classList.add('app-busy');
      }, 160);
    }
  }

  function endBusy() {
    busyDepth = Math.max(0, busyDepth - 1);
    if (busyDepth > 0) return;

    clearTimeout(busyTimer);
    busyTimer = null;
    el('busyOverlay')?.classList.add('hidden');
    document.body.classList.remove('app-busy');
    document.querySelector('main')?.removeAttribute('aria-busy');
  }

  function showOnly(viewId) {
    ['loadingView', 'setupView', 'closedView', 'appView', 'adminView','loginView','historyView','usersView','auditView','registrationView','pendingAccessView'].forEach(id => {
      el(id).classList.toggle('hidden', id !== viewId);
    });
  }

  function apiRead(action,params={}){return apiRequest({...params,action});}
  function formatPhone(value) {
    const digits = String(value || '').replace(/\D/g, '').slice(0, 11);
    if (digits.length <= 2) return digits;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }

  function formatDate(value) {
    const date = new Date(`${value}T12:00:00`);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat('pt-BR').format(date);
  }

  function ordinal(number) {
    const n = Number(number) || 0;
    return `${n}º`;
  }

  function createRequestId() {
    if (window.crypto?.randomUUID) return crypto.randomUUID();
    return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function cssEscape(value) {
    if (window.CSS?.escape) return CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  }

  function toast(message, isError = false) {
    const node = el('toast');
    node.textContent = message;
    node.classList.remove('hidden', 'error');
    if (isError) node.classList.add('error');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => node.classList.add('hidden'), 3800);
  }

  // Homologação local: não registra PWA nem interfere nos caches de produção.
  function registerServiceWorker() {}
})();
