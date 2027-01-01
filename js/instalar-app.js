(() => {
  'use strict';
  let deferredPrompt = null;
  let installed = false;
  const standalone = () => navigator.standalone === true ||
    ['standalone','fullscreen','minimal-ui'].some(mode => window.matchMedia('(display-mode: ' + mode + ')').matches);
  const panel = () => document.getElementById('pwaInstallPanel');
  const button = () => document.getElementById('pwaInstallBtn');
  function sync() {
    if (panel()) panel().hidden = installed || standalone();
  }
  function help(message) {
    const info = document.getElementById('pwaInstallHelp');
    info.textContent = message;
    info.hidden = false;
    button().setAttribute('aria-expanded', 'true');
  }
  function fallback() {
    const ua = navigator.userAgent || '';
    if (/iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
      help('No iPhone ou iPad, abra o link no Safari, toque em Compartilhar, Adicionar à Tela de Início e confirme. Se aparecer “Abrir como App da Web”, ative essa opção.');
    } else if (/Android/i.test(ua)) {
      help('Abra este link no Chrome. Toque no menu ⋮, depois em Instalar app ou Adicionar à tela inicial e confirme.');
    } else {
      help('No Chrome ou Edge, abra o menu do navegador e procure Instalar página como aplicativo. Se a opção não aparecer, use o menu para criar um atalho.');
    }
  }
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredPrompt = event;
    sync();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferredPrompt = null;
    sync();
  });
  function initShare() {
    const shareButton = document.getElementById('appShareBtn');
    const status = document.getElementById('appShareStatus');
    const linkField = document.getElementById('appShareLink');
    if (!shareButton || !status || !linkField) return;
    // Never share the current URL: it may contain an authentication callback.
    const url = 'https://ebdadvicosa.github.io/pedidos-revistas-ebd-ad-vicosa/';
    const title = 'Pedidos de Revistas EBD - AD Viçosa';
    const report = message => { status.textContent = message; status.hidden = false; };
    shareButton.addEventListener('click', async () => {
      status.hidden = true;
      linkField.hidden = true;
      shareButton.disabled = true;
      try {
        if (typeof navigator.share === 'function') {
          try {
            await navigator.share({ title, text: 'Acesse o aplicativo de pedidos de revistas da EBD.', url });
            return;
          } catch (error) {
            if (error && error.name === 'AbortError') return;
          }
        }
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          try {
            await navigator.clipboard.writeText(url);
            report('Link copiado! Cole na conversa em que deseja compartilhar.');
            return;
          } catch (_) { /* Manual copy remains available. */ }
        }
        linkField.value = url;
        linkField.hidden = false;
        report('Copie o link oficial abaixo para compartilhar.');
        linkField.focus();
        linkField.select();
      } finally {
        shareButton.disabled = false;
      }
    });
  }
  function init() {
    initShare();
    if (!panel() || !button()) return;
    sync();
    button().addEventListener('click', async () => {
      if (!deferredPrompt) { fallback(); return; }
      const promptEvent = deferredPrompt;
      deferredPrompt = null;
      button().disabled = true;
      try {
        await promptEvent.prompt();
        const result = await promptEvent.userChoice;
        if (result.outcome === 'accepted') { installed = true; sync(); }
        else help('Instalação cancelada. Você pode instalar mais tarde.');
      } catch (_) { fallback(); }
      finally { button().disabled = false; }
    });
    ['standalone','fullscreen','minimal-ui'].forEach(mode => {
      const query = window.matchMedia('(display-mode: ' + mode + ')');
      if (query.addEventListener) query.addEventListener('change', sync);
    });
    if ('serviceWorker' in navigator && window.isSecureContext) {
      navigator.serviceWorker.register('./sw.js', {scope: './', updateViaCache: 'none'}).catch(() => {});
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once: true});
  else init();
})();
