(() => {
  'use strict';
  const dialogs = {responsavel:'tutorialResponsavel',tesoureiro:'tutorialTesoureiro'};
  let trigger = null;
  document.addEventListener('click', event => {
    const open = event.target.closest?.('[data-tutorial]');
    if (open) {
      const dialog = document.getElementById(dialogs[open.dataset.tutorial]);
      if (!dialog || dialog.open || !dialog.showModal) return;
      trigger = open;
      dialog.showModal();
      return;
    }
    const close = event.target.closest?.('[data-tutorial-close]');
    if (close) close.closest('dialog')?.close();
  });
  document.querySelectorAll('dialog.tutorial-dialog').forEach(dialog => {
    dialog.addEventListener('close', () => {
      if(trigger?.isConnected && trigger.getClientRects().length) trigger.focus();
      trigger=null;
    });
  });
})();
