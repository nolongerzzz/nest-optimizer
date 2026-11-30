'use strict';
/* preload-site.js - what the NSO page itself may ask the desktop shell for.
   Deliberately small: the page cannot reach printers, credentials or files
   through this. It can tell that it is running in the desktop app, ask for
   the Printers window, ask for an update check, and hand over a sliced file
   to be sent (the app then asks the owner before anything is started).

   When an update is ready it also adds one button to the window (bottom,
   beside the HUD). The site's own files are not changed for it. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nsoDesktop', {
  desktop: true,
  openPrinters: () => ipcRenderer.send('site:open-printers'),
  checkForUpdates: () => ipcRenderer.send('site:check-updates'),
  /* The Print card's Send to printer: the page hands over a sliced file's name and bytes. The app picks the printer and asks the
     owner before anything moves; the page never sees an address or an access code. Resolves { ok, message, cancelled? }. */
  sendToPrinter: (name, bytes) => ipcRenderer.invoke('site:send', String(name), bytes),
  onSendProgress: (fn) => { ipcRenderer.on('site:send-progress', (e, sent, total) => fn(sent, total)); },
  /* One line about the owner's printers for the Print card ("A1 mini: printing, 42 %"), sent whenever it changes. Words only. */
  onPrinterState: (fn) => { ipcRenderer.on('site:printer-state', (e, text) => fn(String(text || ''))); ipcRenderer.send('site:printer-state-please'); }
});

/* One thing is added to the window, and only when there is an update: an "Update ready" button at the bottom right. Printers is the
   Print card's own button (the owner, 2026-11-30: off the plate, into the card). */
function strip() {
  if (document.getElementById('nso-desktop-strip')) return;
  const css = document.createElement('style');
  css.textContent =
    '#nso-desktop-strip{position:fixed;right:118px;bottom:10px;z-index:2147483000;font:600 11px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;letter-spacing:.08em;text-transform:uppercase}' +
    '#nso-desktop-strip button{font:inherit;letter-spacing:inherit;text-transform:inherit;color:#06121f;background:#4aa8ff;border:1px solid #4aa8ff;border-radius:8px;padding:8px 11px;cursor:pointer}' +
    '#nso-desktop-strip button:disabled{opacity:.7;cursor:default}' +
    '#nso-desktop-strip button[hidden]{display:none}';
  const box = document.createElement('div'); box.id = 'nso-desktop-strip';
  const update = document.createElement('button'); update.type = 'button'; update.id = 'nso-desktop-update'; update.hidden = true;
  update.addEventListener('click', () => ipcRenderer.send('site:check-updates'));
  box.appendChild(update);
  document.head.appendChild(css); document.body.appendChild(box);
}
function showUpdate(state) {
  const b = document.getElementById('nso-desktop-update');
  if (!b) return;
  b.hidden = !state.available && !state.busy;
  b.disabled = !!state.busy;
  b.textContent = state.busy ? 'Updating...' : state.available ? 'Update ready (' + state.available.count + ')' : '';
}
let last = { available: null, busy: false };
ipcRenderer.on('site:update-state', (e, state) => { last = state; showUpdate(state); });
window.addEventListener('DOMContentLoaded', () => { strip(); showUpdate(last); });
