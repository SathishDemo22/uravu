/* Uravu – install as an app (PWA), then start the app */
/* ---------- install as an app (PWA) ---------- */
let installEvt = null;
const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function installRow() {
  if (isStandalone()) return '';
  if (installEvt) return `<button class="install" data-act="install"><span class="ic">${ICON.install}</span><span><b>Install Uravu</b><small>Opens like an app. Works offline.</small></span></button>`;
  if (isIOS()) return `<div class="install"><span class="ic">${ICON.install}</span><span><b>Install Uravu</b><small>Tap Share, then “Add to Home Screen”</small></span></div>`;
  return '';
}
async function installApp() {
  if (!installEvt) return;
  const ev = installEvt; installEvt = null; ev.prompt();
  try { await ev.userChoice; } catch (e) {}
  rerender();
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (['home', 'settings'].includes(cur().p)) rerender(); });
window.addEventListener('appinstalled', () => { installEvt = null; toast('Uravu installed'); });
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  // The app opens from its saved files; a new version is fetched behind it and takes over when nobody is looking:
  // the next time Uravu is opened, or when it goes to the background with nothing half-typed.
  let swReg = null, swapping = false;
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').then(r => { swReg = r; }).catch(() => {}); });
  document.addEventListener('visibilitychange', () => {
    if (!swReg) return;
    if (document.visibilityState === 'visible') { swReg.update().catch(() => {}); return; }
    if (swReg.waiting && !undoState && !isForm(cur()) && !isSheet(cur()) && !document.querySelector('#app input:not([type=search]), #app textarea')) { swapping = true; swReg.waiting.postMessage('take-over'); }
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (swapping) { swapping = false; location.reload(); } });
}

if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
load();
// open where the address says (a refresh, a reopened app, or an app-icon shortcut like ./#people)
{ const st = parseRoute(location.hash); if (st) ui.stack = st; }
if (history.state && typeof history.state.d === 'number') histDepth = history.state.d;
else { histDepth = 0; history.replaceState({ d: 0 }, '', urlAt(0)); }   // a fresh open: Home is the first step back
render();
if (!cloudConfigured()) IDB.sweep().catch(() => {});
cloudInit();   // signed in: connect and sync in the background (never holds up opening the app)
