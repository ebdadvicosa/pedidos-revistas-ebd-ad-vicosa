(() => {
  "use strict";
  const init=()=>{
    const view=document.getElementById('adminView'),nav=view.querySelector('.premium-nav'),title=view.querySelector('#premiumModuleTitle');
    const panels=[...view.querySelectorAll('[data-premium-panel]')],buttons=[...nav.querySelectorAll('[data-premium-target]')];
    const labels={inicio:'Visão geral',pedidos:'Pedidos',financeiro:'Financeiro',betel:'Resumo Betel',precos:'Preços',config:'Configurações'};
    let selected='inicio';
    function open(key,focus=false){
      if(!Object.hasOwn(labels,key))return;
      selected=key;
      panels.forEach(p=>{p.hidden=!p.dataset.premiumPanel.split(' ').includes(key);});
      buttons.forEach(b=>{if(b.dataset.premiumTarget===key)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
      title.textContent=labels[key];
      if(focus){title.focus({preventScroll:true});window.scrollTo({top:Math.max(0,view.getBoundingClientRect().top+window.scrollY-12),behavior:'auto'});}
    }
    buttons.forEach(b=>b.addEventListener('click',()=>open(b.dataset.premiumTarget,true)));
    const search=view.querySelector('#premiumUnitSearch'),rows=view.querySelector('#adminUnitList'),empty=view.querySelector('#premiumSearchEmpty');
    const normalize=v=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
    function filter(){
      const q=normalize(search.value);let count=0;
      const items=[...rows.querySelectorAll('.admin-unit-row')];
      items.forEach(r=>{const match=normalize(r.querySelector('.admin-unit-name')?.textContent||'').includes(q);r.hidden=!match;if(match)count++;});
      empty.hidden=!q||!items.length||count>0;
    }
    search.addEventListener('input',filter);
    new MutationObserver(filter).observe(rows,{childList:true});
    let wasVisible=false;
    function updateShell(){
      const visible=!view.classList.contains('hidden');
      document.body.classList.toggle('premium-admin-active',visible);
      if(visible&&!wasVisible)open(selected);
      wasVisible=visible;
    }
    new MutationObserver(updateShell).observe(view,{attributes:true,attributeFilter:['class']});
    open('inicio');updateShell();
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
