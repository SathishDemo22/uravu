/* Uravu – cloud: sign-in, your data in Supabase, document vault (encrypted on this device) */
/* With config.js filled in you must sign in, and your account holds your family. This device keeps a copy, so the
   app opens straight away and works with no internet: every change is written to the copy first, then sent to the
   account. Document numbers, notes and files are never in the copy readable: they stay encrypted with the vault key.
   Signing out erases the copy.
   Changes are found by comparing the data with what the account has, then pushed; changes from your other
   devices arrive live. Newest edit wins (by updated_at). Deletes are soft.
   Without config.js values the app works as before, on this device only. */
const CLOUD_CFG = window.URAVU_CONFIG || {};
const cloudConfigured = () => !!window.__uravuCloudApi || !!(CLOUD_CFG.supabaseUrl && CLOUD_CFG.supabaseAnonKey);
const CLOUD_TABLES = ['settings', 'people', 'likes', 'links', 'events', 'docs', 'doc_terms', 'functions', 'guests', 'gifts'];
const VAULT_TABLES = { docs: ['f', 'note', 'title', 'fileMeta'], doc_terms: ['f'] };   // these fields are encrypted
const VAULT_ITER = 600000;
// phase: off (no cloud) | connecting | signin | loading | offline (nothing loaded yet) | error | ready
// status, once ready: synced | syncing | offline (changes wait in the copy) | error
const cloud = { api: null, user: null, phase: 'off', status: 'off', last: '', err: '', key: null, vault: null, pending: 0, lockedN: 0, needsRender: false, live: false, base: null, old: null, connected: false, delFiles: [] };

/* ---------- data ⇄ rows ---------- */
function hashStr(str) {   // cyrb53: a quick fingerprint, only to notice changes
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
const stable = o => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v);
const rowHash = data => hashStr(stable(data));
const likeId = (pid, l) => pid + '~' + hashStr(String(l.cat) + '\u0001' + String(l.val));
// Old saved data may have items without an id; sync needs one
function ensureIds(s) {
  let n = 0; const fix = a => (a || []).forEach(x => { if (x && !x.id) { x.id = uid(); n++; } });
  fix(s.edges); fix(s.events); fix(s.docs); fix(s.funcs); fix(s.given);
  (s.docs || []).forEach(d => fix(d.terms)); (s.funcs || []).forEach(f => fix(f.guests));
  return n;
}
// One row per thing. Children carry their parent's id in _p.
function toRows(s) {
  const m = new Map(), put = (t, id, data) => m.set(t + '|' + id, { t, id, data });
  put('settings', 'main', { me: s.me, settings: s.settings || {}, blocked: s.blocked || [] });
  for (const [id, p] of Object.entries(s.people || {})) {
    const { likes, ...rest } = p; put('people', id, rest);
    (likes || []).forEach(l => put('likes', likeId(id, l), Object.assign({}, l, { _p: id })));
  }
  (s.edges || []).forEach(e => put('links', e.id, e));
  (s.events || []).forEach(e => put('events', e.id, e));
  (s.docs || []).forEach(d => { const { terms, ...rest } = d; put('docs', d.id, rest); (terms || []).forEach(t => put('doc_terms', t.id, Object.assign({}, t, { _p: d.id }))); });
  (s.funcs || []).forEach(f => { const { guests, ...rest } = f; put('functions', f.id, rest); (guests || []).forEach(g => put('guests', g.id, Object.assign({}, g, { _p: f.id }))); });
  (s.given || []).forEach(x => put('gifts', x.id, x));
  return m;
}
// Back from rows to the app's data. Things keep the order they had in prev; new ones go after.
function fromRows(m, prev) {
  const all = [...m.values()], of = t => all.filter(r => r.t === t);
  const ordered = (rows, prevIds) => { const ix = new Map(prevIds.map((id, i) => [id, i])); return rows.map((r, i) => [r, ix.has(r.id) ? ix.get(r.id) : 1e9 + i]).sort((a, b) => a[1] - b[1]).map(x => x[0]); };
  const strip = d => { const o = Object.assign({}, d); delete o._p; return o; };
  const kids = (t, pid, prevList) => ordered(of(t).filter(r => r.data._p === pid), (prevList || []).map(x => x.id)).map(r => strip(r.data));
  const main = (m.get('settings|main') || {}).data || {};
  const s = Object.assign({}, prev);
  s.me = main.me || prev.me; s.settings = main.settings || prev.settings || { lang: 'both' };
  if ('blocked' in prev || (main.blocked || []).length) s.blocked = main.blocked || prev.blocked || [];
  s.people = {};
  for (const r of ordered(of('people'), Object.keys(prev.people || {}))) {
    const old = (prev.people || {})[r.id], lk = ordered(of('likes').filter(x => x.data._p === r.id), (old && old.likes || []).map(l => likeId(r.id, l)));
    s.people[r.id] = Object.assign({}, r.data, { likes: lk.map(x => strip(x.data)) });
  }
  s.edges = ordered(of('links'), (prev.edges || []).map(x => x.id)).map(r => r.data);
  s.events = ordered(of('events'), (prev.events || []).map(x => x.id)).map(r => r.data);
  s.docs = ordered(of('docs'), (prev.docs || []).map(x => x.id)).map(r => { const old = (prev.docs || []).find(x => x.id === r.id); return Object.assign({}, r.data, { terms: kids('doc_terms', r.id, old && old.terms) }); });
  s.funcs = ordered(of('functions'), (prev.funcs || []).map(x => x.id)).map(r => { const old = (prev.funcs || []).find(x => x.id === r.id); return Object.assign({}, r.data, { guests: kids('guests', r.id, old && old.guests) }); });
  const gifts = ordered(of('gifts'), (prev.given || []).map(x => x.id)).map(r => r.data);
  if ('given' in prev || gifts.length) s.given = gifts;   // older saved data has no moi list: don't add an empty one
  return s;
}

/* ---------- small store on the device: the copy of your family, the vault key (and, from older versions, sync notes) ---------- */
const SDB = (() => {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    try { const r = indexedDB.open('uravu-sync', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }
    catch (e) { rej(e); }
  }));
  const run = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('kv', mode), r = fn(t.objectStore('kv')); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); }); };
  return { open, get: k => run('readonly', st => st.get(k)), put: (k, v) => run('readwrite', st => st.put(v, k)), del: k => run('readwrite', st => st.delete(k)) };
})();
// What the account has, row by row (fingerprint + time + still to send). Kept with the copy.
const newState = () => ({ rows: {}, cursor: '', setup: false, locked: {} });
let syncState = null;
// The empty starting point before the account's data has loaded
const cloudEmpty = () => ({ me: 'me', people: { me: blankPerson('me', {}) }, edges: [], events: [], settings: { lang: 'both' }, blocked: [], docs: [], funcs: [], given: [] });

/* ---------- vault: AES-GCM with a key made from the vault PIN (PBKDF2) ---------- */
const te = new TextEncoder(), td = new TextDecoder();
function b64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(str) { const bin = atob(str), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; }
// 256 bits from the PIN. Used as the vault key itself (a vault whose PIN was never changed), or to unwrap it.
async function vaultBits(pin, saltB64, iter) {
  const base = await crypto.subtle.importKey('raw', te.encode(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: unb64(saltB64), iterations: iter || VAULT_ITER, hash: 'SHA-256' }, base, 256));
}
const aesKey = raw => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
async function sealBytes(key, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
}
async function openBytes(key, bytes) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12))); }
const sealJSON = async (key, obj) => 'v1:' + b64(await sealBytes(key, te.encode(JSON.stringify(obj))));
async function openJSON(key, str) { if (!/^v1:/.test(str)) throw new Error('unknown format'); return JSON.parse(td.decode(await openBytes(key, unb64(str.slice(3))))); }
// Split a document row into what may be stored as it is, and what must be encrypted
function splitSecret(t, data) {
  const plain = {}, secret = {};
  for (const [k, v] of Object.entries(data)) (VAULT_TABLES[t].includes(k) ? secret : plain)[k] = v;
  return { plain, secret };
}

/* ---------- the Supabase connection ---------- */
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load ' + src)); document.head.appendChild(s); }); }
const backTo = () => location.origin + location.pathname;
// Reading gives up when the server hasn't started to answer in 15 seconds, so a dead connection shows "Try again"
// instead of loading for ever. Once an answer starts it may take as long as it needs; saving is never cut off.
async function cloudFetch(url, opts = {}) {
  if ((opts.method || 'GET').toUpperCase() !== 'GET') return fetch(url, opts);
  const ctl = new AbortController(), outer = opts.signal;
  if (outer) { if (outer.aborted) ctl.abort(outer.reason); else outer.addEventListener('abort', () => ctl.abort(outer.reason), { once: true }); }
  let late = false; const h = setTimeout(() => { late = true; ctl.abort(); }, 15000);
  try { return await fetch(url, Object.assign({}, opts, { signal: ctl.signal })); }
  catch (e) { throw late ? new Error('network timed out') : e; }
  finally { clearTimeout(h); }
}
function supabaseApi() {
  const sb = window.supabase.createClient(CLOUD_CFG.supabaseUrl, CLOUD_CFG.supabaseAnonKey, {
    auth: { flowType: 'pkce', detectSessionInUrl: false, persistSession: true, autoRefreshToken: true, storageKey: 'uravu.auth' },
    global: { fetch: cloudFetch },
  });
  const who = s => s && s.user ? { uid: s.user.id, email: s.user.email || '' } : null;
  const ok = r => { if (r.error) throw r.error; return r.data; };
  let me = null;
  const bucket = () => sb.storage.from('vault');
  return {
    google: !!CLOUD_CFG.google,
    async session() { const s = who(ok(await sb.auth.getSession()).session); me = s; return s; },
    onAuth(fn) { sb.auth.onAuthStateChange((ev, s) => { me = who(s); setTimeout(() => fn(me, ev), 0); }); },
    async exchange(code) { ok(await sb.auth.exchangeCodeForSession(code)); },
    async signUp(email, password) { const d = ok(await sb.auth.signUp({ email, password, options: { emailRedirectTo: backTo() } })); return { confirm: !d.session }; },
    async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
    async sendCode(email) { ok(await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: backTo(), shouldCreateUser: true } })); },
    async verifyCode(email, token) { ok(await sb.auth.verifyOtp({ email, token, type: 'email' })); },
    async signInGoogle() { ok(await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: backTo() } })); },
    async signOut() { await sb.auth.signOut({ scope: 'local' }); me = null; },
    // rows changed since a server time, oldest first, in pages
    async pull(t, since) {
      const out = new Map(); let from = since || '', guard = 0;
      for (;;) {
        let q = sb.from(t).select('*').order('server_at', { ascending: true }).order('id', { ascending: true }).limit(1000);
        if (from) q = q.gte('server_at', from);
        const rows = ok(await q);
        rows.forEach(r => out.set(r.id, r));
        if (rows.length < 1000 || ++guard > 200) break;
        const next = rows[rows.length - 1].server_at; if (next === from) break; from = next;
      }
      return [...out.values()];
    },
    async get(t, ids) { return ok(await sb.from(t).select('*').in('id', ids)); },
    // returns the ids actually written (an older edit than the cloud's is skipped by the database)
    async push(t, rows) {
      const data = ok(await sb.from(t).upsert(rows.map(r => Object.assign({ owner_id: me.uid }, r)), { onConflict: 'owner_id,id' }).select('id'));
      return new Set(data.map(r => r.id));
    },
    async count(t) { const r = await sb.from(t).select('id', { count: 'exact', head: true }).eq('deleted', false); if (r.error) throw r.error; return r.count || 0; },
    async getVault() { const d = ok(await sb.from('settings').select('data').eq('id', 'vault').eq('deleted', false).maybeSingle()); return d ? d.data : null; },
    async insertVault(v) {
      const r = await sb.from('settings').insert({ owner_id: me.uid, id: 'vault', data: v, updated_at: new Date().toISOString() });
      if (r.error) { if (r.error.code === '23505') return false; throw r.error; }
      return true;
    },
    // Replace the vault row, only if it still is the one the PIN was checked against
    async updateVault(old, v) {
      const cur = ok(await sb.from('settings').select('data, updated_at').eq('id', 'vault').eq('deleted', false).maybeSingle());
      if (!cur || !cur.data || cur.data.salt !== old.salt) return false;
      const at = new Date(Math.max(Date.now(), Date.parse(cur.updated_at) + 1)).toISOString();   // newer than the row, even with a slow clock
      const d = ok(await sb.from('settings').update({ data: v, updated_at: at }).eq('id', 'vault').eq('data->>salt', old.salt).select('id'));
      return d.length > 0;
    },
    async upload(name, bytes) { ok(await bucket().upload(me.uid + '/' + name, new Blob([bytes], { type: 'application/octet-stream' }), { upsert: true, contentType: 'application/octet-stream' })); },
    // files open only through a signed link that lasts one minute
    async download(name) {
      const r = await bucket().createSignedUrl(me.uid + '/' + name, 60);
      if (r.error) { if (/not.?found|404/i.test(r.error.message + (r.error.statusCode || ''))) return null; throw r.error; }
      const res = await fetch(r.data.signedUrl); if (res.status === 404 || res.status === 400) return null; if (!res.ok) throw new Error('download ' + res.status);
      return new Uint8Array(await res.arrayBuffer());
    },
    async removeFiles(names) { if (names.length) ok(await bucket().remove(names.map(n => me.uid + '/' + n))); },
    async listFiles() {
      const out = []; for (let off = 0; ; off += 1000) { const d = ok(await bucket().list(me.uid, { limit: 1000, offset: off })); d.forEach(f => out.push(f.name)); if (d.length < 1000) break; }
      return out;
    },
    // Live updates: call fn whenever one of this user's rows changes on another device (RLS applies here too)
    subscribe(fn) {
      const ch = sb.channel('uravu-' + me.uid);
      for (const t of CLOUD_TABLES) ch.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: 'owner_id=eq.' + me.uid }, () => fn('change'));
      ch.subscribe(st => fn(st === 'SUBSCRIBED' ? 'live' : st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED' ? 'down' : ''));
      return () => { sb.removeChannel(ch); };
    },
    // morning reminders (js/remind.js): this device's push address, and the account's hour, time zone and document dates
    async remindGet() { return ok(await sb.from('push_prefs').select('hour, tz, doc_dues').maybeSingle()); },
    async remindPrefs(p) { ok(await sb.from('push_prefs').upsert(Object.assign({ owner_id: me.uid, updated_at: new Date().toISOString() }, p), { onConflict: 'owner_id' })); },
    async remindDevice(s) { ok(await sb.from('push_devices').upsert({ owner_id: me.uid, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, ua: navigator.userAgent.slice(0, 200) }, { onConflict: 'owner_id,endpoint' })); },
    async remindDeviceDel(endpoint) { ok(await sb.from('push_devices').delete().eq('endpoint', endpoint)); },
    async remindTest() { const r = await sb.functions.invoke('uravu-reminders', { body: { test: true } }); if (r.error) throw r.error; return r.data; },
    async deleteAccount() {
      const files = await this.listFiles();
      for (let i = 0; i < files.length; i += 100) await this.removeFiles(files.slice(i, i + 100));
      ok(await sb.rpc('delete_my_account'));
      await sb.auth.signOut({ scope: 'local' }); me = null;
    },
  };
}

/* ---------- status ---------- */
function cloudStatusText() {
  if (!cloudConfigured()) return '';
  if (!cloud.user) return 'Not signed in.';
  const s = cloud.status;
  if (s === 'syncing') return 'Saving…';
  const n = cloud.pending, kept = COPY.ok && n ? ` ${n} change${n === 1 ? ' is' : 's are'} kept on this device and will be sent when you’re back online.` : '';
  if (s === 'offline') return 'Offline.' + (COPY.ok ? kept || ' You can still look around and make changes.' : ' You can look around, but changes can’t be saved until you’re back online.');
  if (s === 'error') return 'Couldn’t reach your account: ' + (cloud.err || 'unknown problem') + '. Trying again.' + kept;
  const v = docsWaiting() ? (cloud.vault ? ' Documents need your vault PIN.' : ' Set a vault PIN to save documents.') : '';
  return 'Everything is saved in your account' + (cloud.last ? ', ' + agoTxt(cloud.last) : '') + '.' + (cloud.live ? ' Live: changes from your other devices appear by themselves.' : '') + v;
}
function agoTxt(iso) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 45 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : 'on ' + fmtDate(iso.slice(0, 10));
}
const cloudDot = () => !cloud.user ? '' : cloud.status === 'synced' && !docsWaiting() ? 'ok' : cloud.status === 'syncing' ? 'busy' : 'warn';
const netDown = () => cloud.phase === 'ready' && (cloud.status === 'offline' || !navigator.onLine);
const readOnly = () => netDown() && !COPY.ok;   // no copy on this device (storage blocked or full): offline changes have nowhere to go
function setStatus(s, err) {
  cloud.status = s; if (err !== undefined) cloud.err = err;
  document.querySelectorAll('[data-cloud-status]').forEach(el => { el.textContent = cloudStatusText(); });
  document.querySelectorAll('[data-cloud-dot]').forEach(el => { el.dataset.cloudDot = cloudDot(); });
  const bar = document.getElementById('roBar'); if (bar) { bar.hidden = !netDown(); bar.textContent = readOnly() ? 'Offline: view only. Changes need internet.' : 'Offline. Changes are kept on this device.'; }
  document.body.classList.toggle('is-offline', netDown());
}

/* ---------- saving ---------- */
let syncChain = Promise.resolve(), syncTimer = null, cloudApplying = false, retryTimer = null;
const locked = fn => (syncChain = syncChain.then(fn, fn));
// Compare the data with what the account has; anything different is marked to send, stamped with the time of the edit
// Runs in one go (nothing is awaited), so it is safe at any moment, even while a sync is waiting for the network
async function detect() {
  if (!syncState) return 0;
  ensureIds(S);
  const rows = toRows(S), now = new Date().toISOString(); let n = 0;
  const later = u => { const t = Math.max(Date.parse(now), u ? Date.parse(u) + 1 : 0); return new Date(t).toISOString(); };
  for (const [k, r] of rows) {
    const h = rowHash(r.data), m = syncState.rows[k];
    if (!m || m.d || m.h !== h) { syncState.rows[k] = { h, u: later(m && m.u), p: 1 }; n++; }
  }
  for (const [k, m] of Object.entries(syncState.rows)) if (!m.d && !rows.has(k)) { syncState.rows[k] = { h: '', u: later(m.u), p: 1, d: 1 }; n++; }
  cloud.pending = Object.values(syncState.rows).filter(m => m.p).length;
  return n;
}
// The app's data after rows were put back together: fill in defaults
function finishData(next) {
  if (!next.people[next.me]) next.people[next.me] = blankPerson(next.me, { name: 'Me' });
  for (const id in next.people) next.people[id] = blankPerson(id, next.people[id]);
  ['edges', 'events', 'blocked', 'docs', 'funcs', 'given'].forEach(k => { next[k] = next[k] || []; });
  next.settings = next.settings || { lang: 'both' };
  return next;
}
const canDraw = () => !(isForm(cur0()) || isSheet(cur0()));
// Put rows from the account into the app's data. Newest edit wins.
async function applyRemote(list, opts = {}) {
  // Open the encrypted ones first. After this nothing is awaited, so an edit made meanwhile can't be overwritten.
  const opened = new Map();
  if (cloud.key) await Promise.all(list.map(async x => { if (VAULT_TABLES[x.t] && x.r.secret && !x.r.deleted) { try { opened.set(x.r, await openJSON(cloud.key, x.r.secret)); } catch (e) {} } }));
  const cur = opts.replace ? new Map() : toRows(S); let changed = 0;
  for (const { t, r } of list) {
    const k = t + '|' + r.id, m = syncState.rows[k];
    if (t === 'settings' && r.id === 'vault') { if (!r.deleted) cloud.vault = r.data; continue; }
    const lk = syncState.locked[k];
    if (!opts.replace && m && m.u >= r.updated_at) { if (lk && lk.r.updated_at <= m.u) delete syncState.locked[k]; continue; }   // ours is the same or newer
    if (lk && lk.r.p && lk.r.updated_at > r.updated_at) continue;   // changed here, not sent yet, and the vault is locked
    if (r.deleted) { cur.delete(k); delete syncState.locked[k]; syncState.rows[k] = { h: '', u: r.updated_at, p: 0, d: 1 }; changed++; continue; }
    let data = r.data;
    if (VAULT_TABLES[t] && r.secret) {
      if (!opened.has(r)) { syncState.locked[k] = { t, r }; continue; }
      data = Object.assign({}, data, opened.get(r));
    }
    delete syncState.locked[k];
    cur.set(k, { t, id: r.id, data });
    syncState.rows[k] = { h: rowHash(data), u: r.updated_at, p: r.p ? 1 : 0 };   // r.p: a change made here before the vault was locked
    changed++;
  }
  cloud.lockedN = Object.keys(syncState.locked).length;
  if (!changed && !opts.replace) return 0;
  S = finishData(fromRows(cur, S)); kc = {}; dataVer++;
  if (cloud.phase === 'ready') { if (canDraw()) render(); else cloud.needsRender = true; }
  return changed;
}
const cur0 = () => ui.stack[ui.stack.length - 1];
async function pullAll(opts) {
  const since = syncState.cursor ? new Date(Date.parse(syncState.cursor) - 120000).toISOString() : '';   // a little overlap, in case of slow saves
  const list = []; let max = syncState.cursor;
  // all tables at once: one after another, opening the app took ten round trips
  const got = await Promise.all(CLOUD_TABLES.map(t => cloud.api.pull(t, since)));
  CLOUD_TABLES.forEach((t, i) => { for (const r of got[i]) { list.push({ t, r }); if (!max || r.server_at > max) max = r.server_at; } });
  await applyRemote(list, opts);
  syncState.cursor = max || '';
}
async function pushAll() {
  const byT = {}, current = toRows(S);
  for (const [k, m] of Object.entries(syncState.rows)) if (m.p) { const t = k.slice(0, k.indexOf('|')); (byT[t] = byT[t] || []).push([k, m]); }
  for (const t of CLOUD_TABLES) {
    const items = byT[t]; if (!items) continue;
    const send = [];
    for (const [k, m] of items) {
      const id = k.slice(t.length + 1);
      if (m.d) { send.push([k, Object.assign({ id, data: {}, updated_at: m.u, deleted: true }, VAULT_TABLES[t] ? { secret: null } : {})]); continue; }
      const r = current.get(k); if (!r) continue;
      if (VAULT_TABLES[t]) {
        if (!cloud.key) continue;   // documents wait for the vault PIN
        const { plain, secret } = splitSecret(t, r.data);
        send.push([k, { id, data: plain, secret: await sealJSON(cloud.key, secret), updated_at: m.u, deleted: false }]);
      }
      else send.push([k, { id, data: r.data, updated_at: m.u, deleted: false }]);
    }
    for (let i = 0; i < send.length; i += 200) {
      const part = send.slice(i, i + 200), done = await cloud.api.push(t, part.map(x => x[1]));
      const stale = [];   // changed again here while it was being sent (u differs): leave it, the next sync sends it
      for (const [k, row] of part) { if (!syncState.rows[k] || syncState.rows[k].u !== row.updated_at) continue; syncState.rows[k].p = 0; if (!done.has(row.id)) stale.push([row.id, row.updated_at]); }
      // the account had a newer edit: take it
      if (stale.length) { const sent = new Map(stale), got = await cloud.api.get(t, [...sent.keys()]); for (const r of got) { const m = syncState.rows[t + '|' + r.id]; if (m && m.u === sent.get(r.id)) m.u = ''; } await applyRemote(got.map(r => ({ t, r }))); }
    }
  }
  cloud.pending = Object.values(syncState.rows).filter(m => m.p).length;
}
const isNetErr = e => !navigator.onLine || /fetch|network|load failed|timed? ?out/i.test(String(e && (e.message || e)));
function runSync() {
  if (!cloud.user || !syncState || !syncState.setup) return Promise.resolve();
  if (!cloud.connected) { if (!navigator.onLine) { setStatus('offline'); return Promise.resolve(); } return connect().then(() => cloud.connected ? runSync() : undefined); }
  return locked(async () => {
    if (!syncState) return;
    if (!navigator.onLine) { setStatus('offline'); return; }
    const wasDown = cloud.status === 'offline' || cloud.status === 'error';
    setStatus('syncing');
    try {
      await detect();
      if (!cloud.vault) await vaultRefresh().catch(() => {});
      await pullAll();
      if (cloud.key && Object.keys(syncState.locked).length) await applyRemote(Object.values(syncState.locked).map(x => ({ t: x.t, r: Object.assign({}, x.r) })));
      await detect();
      await pushAll();
      await flushFileDeletes().catch(() => {});
      cloud.base = structuredClone(toRows(S));   // what the account has now: an offline edit goes back to this
      cloud.last = new Date().toISOString();
      setStatus('synced', ''); clearTimeout(retryTimer);
      if (wasDown && !cloud.live) { liveStop(); liveStart(); }   // the live connection may have given up while the account was out of reach
    } catch (e) {
      const off = isNetErr(e);
      setStatus(off ? 'offline' : 'error', off ? '' : String(e && (e.message || e)).slice(0, 140));
      clearTimeout(retryTimer); retryTimer = setTimeout(() => runSync(), 15000);   // keep trying
    }
    copySave();
    if (cloud.needsRender && canDraw()) { cloud.needsRender = false; render(); }
  });
}
// Called by save(). The change is noted now (its time decides "newest wins"), written to this device's copy, and sent
// half a second later, or when the internet is back. Only when there is no copy is an offline change undone.
function cloudSaved() {
  if (cloudApplying || cloud.phase !== 'ready' || !syncState) return;
  if (readOnly()) { undoOffline(); return; }
  detect(); copySave(); askPersist();
  if (netDown()) setStatus(cloud.status);   // the count of changes waiting
  clearTimeout(syncTimer); syncTimer = setTimeout(() => runSync(), 500);
}
let undoQueued = false;
function undoOffline() {
  if (cloud.base) S = finishData(fromRows(structuredClone(cloud.base), S));
  kc = {}; dataVer++;
  toast('You’re offline. That change wasn’t saved.');
  if (!undoQueued) { undoQueued = true; setTimeout(() => { undoQueued = false; render(); }, 0); }   // after the tap that changed it has finished
}
const syncNow = () => { clearTimeout(syncTimer); return runSync(); };

/* ---------- vault files: kept in your account, encrypted; opened into memory when shown ---------- */
// The device's own photo store (pages.js) is used only to move an old copy; in online mode files go to the account.
const LOCAL_IDB = { get: IDB.get, all: IDB.all };
const PHOTO_MEM = new Map(), FILES_HELD = new Set();
const uravuErr = msg => Object.assign(new Error(msg), { uravu: true });
if (cloudConfigured()) Object.assign(IDB, {
  async get(pid) {
    if (PHOTO_MEM.has(pid)) return PHOTO_MEM.get(pid);
    if (!cloud.key || !cloud.user) return null;
    if (!cloud.connected) await connect();
    const enc = await cloud.api.download(pid); if (!enc) return null;
    const v = td.decode(await openBytes(cloud.key, enc)); PHOTO_MEM.set(pid, v); return v;
  },
  async put(pid, v) {
    if (netDown()) throw uravuErr('You’re offline. Add the file when you’re back online.');
    if (!cloud.key) throw uravuErr('Set or enter your vault PIN first: Settings › Account › Document vault.');
    await cloud.api.upload(pid, await sealBytes(cloud.key, te.encode(v))); PHOTO_MEM.set(pid, v);
  },
  // offline, the file is removed from the account at the next sync
  async del(pid) { PHOTO_MEM.delete(pid); if (!cloud.user) return; cloud.delFiles.push(pid); copySave(); if (!netDown()) await flushFileDeletes(); },
  // while Undo is offered: already on the saved list of files to remove, but not removed yet
  hold(pids) { pids.forEach(p => FILES_HELD.add(p)); cloud.delFiles.push(...pids); copySave(); },
  unhold(pids) { pids.forEach(p => FILES_HELD.delete(p)); cloud.delFiles = cloud.delFiles.filter(p => !pids.includes(p)); copySave(); },
  async release(pids) { pids.forEach(p => { FILES_HELD.delete(p); PHOTO_MEM.delete(p); }); if (cloud.user && !netDown()) await flushFileDeletes(); },
  async all() {   // for "Download all my data"
    const out = {};
    for (const pid of new Set((S.docs || []).flatMap(d => d.photos || []))) { try { const v = await IDB.get(pid); if (v) out[pid] = v; } catch (e) {} }
    return out;
  },
});

async function flushFileDeletes() {
  const names = cloud.delFiles.filter(p => !FILES_HELD.has(p)); if (!names.length || !cloud.connected) return;
  await cloud.api.removeFiles(names); cloud.delFiles = cloud.delFiles.filter(x => !names.includes(x)); copySave();
}

/* ---------- the copy on this device ---------- */
// One record per row, under copy|<user>|<table>|<id>, plus one note about the copy (copyInfo) that also says whose it is.
// Only rows that changed are written. A record is never replaced by an older one, so two open windows don't undo
// each other. Encrypted fields are stored encrypted; a document that has no vault key yet isn't stored at all.
const COPY = { ok: false, stop: false, busy: null, again: false, seen: new Map() };
const copyKey = (uid, k) => `copy|${uid}|${k}`, copyRange = p => IDBKeyRange.bound(p, p + '\uffff');
function copySave() {
  if (COPY.stop || !cloud.user || !syncState || !syncState.setup) return Promise.resolve();
  if (COPY.busy) { COPY.again = true; return COPY.busy; }
  COPY.busy = (async () => {
    const was = COPY.ok;
    try { do { COPY.again = false; await copyWrite(); } while (COPY.again && !COPY.stop); }
    catch (e) { COPY.ok = false; if (was) toast('Couldn’t keep a copy on this device. Stay online until your changes are saved.'); }
    finally { COPY.busy = null; if (was !== COPY.ok && cloud.phase === 'ready') setStatus(cloud.status); }
  })();
  return COPY.busy;
}
async function copyWrite() {
  const st = syncState, u = cloud.user, key = cloud.key; if (!st || !u) return;
  const rows = toRows(S), out = [], seal = [];
  for (const [k, m] of Object.entries(st.rows)) {
    const sig = [m.u, m.p, m.d || 0].join(); if (COPY.seen.get(k) === sig) continue;
    if (m.d) { out.push([k, { u: m.u, p: m.p, d: 1 }, k, sig]); continue; }
    const r = rows.get(k); if (!r || rowHash(r.data) !== m.h) continue;   // edited a moment ago: its own save() writes it
    if (!VAULT_TABLES[r.t]) { out.push([k, { u: m.u, p: m.p, data: r.data }, k, sig]); continue; }
    if (!key) continue;
    const { plain, secret } = splitSecret(r.t, r.data);
    seal.push(sealJSON(key, secret).then(s => out.push([k, { u: m.u, p: m.p, data: plain, secret: s }, k, sig])));
  }
  for (const [k, { r }] of Object.entries(st.locked)) {
    const sig = [r.updated_at, r.p || 0].join(); if (COPY.seen.get('L|' + k) === sig) continue;
    out.push([k, { u: r.updated_at, p: r.p || 0, data: r.data, secret: r.secret }, 'L|' + k, sig]);
  }
  const info = { uid: u.uid, email: u.email, cursor: st.cursor, vault: cloud.vault, last: cloud.last, del: cloud.delFiles, order: [...rows.keys()] };
  await Promise.all(seal);
  const db = await SDB.open(); if (syncState !== st || COPY.stop) return;
  await new Promise((res, rej) => {
    const t = db.transaction('kv', 'readwrite'), s = t.objectStore('kv');
    for (const [k, rec] of out) { const id = copyKey(u.uid, k), g = s.get(id); g.onsuccess = () => { if (!g.result || g.result.u <= rec.u) s.put(rec, id); }; }
    s.put(info, 'copyInfo');
    t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error || new Error('storage'));
  });
  out.forEach(x => COPY.seen.set(x[2], x[3])); COPY.ok = true;
}
// Fill the app from this device's copy. False when there is none for this user.
async function copyOpen(u) {
  try {
    const info = await SDB.get('copyInfo'); if (!info || info.uid !== u.uid) return false;
    const db = await SDB.open(), pre = copyKey(u.uid, '');
    const [keys, recs] = await new Promise((res, rej) => { const t = db.transaction('kv', 'readonly'), s = t.objectStore('kv'), a = s.getAllKeys(copyRange(pre)), b = s.getAll(copyRange(pre)); t.oncomplete = () => res([a.result, b.result]); t.onerror = () => rej(t.error); });
    const key = (await SDB.get('key:' + u.uid)) || null, st = newState(), got = [], seen = new Map();
    await Promise.all(recs.map(async (x, i) => {
      const k = keys[i].slice(pre.length), t = k.slice(0, k.indexOf('|')), id = k.slice(t.length + 1), sig = [x.u, x.p, x.d || 0].join();
      if (x.d) { st.rows[k] = { h: '', u: x.u, p: x.p, d: 1 }; seen.set(k, sig); return; }
      let data = x.data;
      if (x.secret) {
        try { data = Object.assign({}, data, await openJSON(key, x.secret)); }
        catch (e) { st.locked[k] = { t, r: { id, data: x.data, secret: x.secret, updated_at: x.u, deleted: false, p: x.p } }; seen.set('L|' + k, [x.u, x.p].join()); return; }
      }
      got.push([k, { t, id, data }]); st.rows[k] = { h: '', u: x.u, p: x.p }; seen.set(k, sig);
    }));
    const at = new Map((info.order || []).map((k, i) => [k, i])); got.sort((a, b) => (at.get(a[0]) ?? 1e9) - (at.get(b[0]) ?? 1e9));
    const m = new Map(got); if (!m.has('settings|main')) return false;
    S = finishData(fromRows(m, cloudEmpty())); kc = {}; dataVer++;
    // fingerprints of what the app holds now, so opening never looks like an edit
    const rows = toRows(S); for (const [k] of got) if (rows.has(k)) st.rows[k].h = rowHash(rows.get(k).data);
    st.cursor = info.cursor || ''; st.setup = true; syncState = st;
    cloud.user = u; cloud.key = key; cloud.vault = info.vault || null; cloud.last = info.last || ''; cloud.delFiles = info.del || [];
    cloud.lockedN = Object.keys(st.locked).length; cloud.pending = Object.values(st.rows).filter(x => x.p).length + Object.values(st.locked).filter(x => x.r.p).length;
    cloud.base = structuredClone(rows); COPY.seen = seen; COPY.ok = true; COPY.stop = false;
    return true;
  } catch (e) { return false; }
}
// Erase the copy (everyone's: a device holds one family at a time)
async function copyWipe() {
  COPY.stop = true; COPY.ok = false; COPY.seen = new Map();
  try { await COPY.busy; } catch (e) {}
  COPY.seen = new Map(); COPY.ok = false;
  try { await SDB.del(copyRange('copy|')); await SDB.del('copyInfo'); } catch (e) {}
}

/* ---------- vault PIN ---------- */
// The vault row (settings 'vault') holds { salt, iter, check } and, once the PIN has been changed, wrap: the vault
// key locked with the PIN. Without wrap, the key is made from the PIN directly. Either way, no PIN and no open key.
async function vaultCreate(pin) {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16))), key = await aesKey(await vaultBits(pin, salt, VAULT_ITER));
  const v = { salt, iter: VAULT_ITER, check: await sealJSON(key, { ok: 'uravu' }) };
  const made = await cloud.api.insertVault(v);   // fails if another device made one first
  if (!made) { await vaultRefresh(); throw new Error('exists'); }
  cloud.vault = v; await vaultKeep(key);
}
// The vault key's bytes from the PIN, checked against the vault's check value
async function vaultOpenRaw(pin, v) {
  const bits = await vaultBits(pin, v.salt, v.iter);
  let raw = bits;
  if (v.wrap) { try { raw = await openBytes(await aesKey(bits), unb64(v.wrap)); } catch (e) { throw new Error('wrong pin'); } finally { bits.fill(0); } }
  const key = await aesKey(raw);
  try { const c = await openJSON(key, v.check); if (c.ok !== 'uravu') throw 0; } catch (e) { raw.fill(0); throw new Error('wrong pin'); }
  return { raw, key };
}
async function vaultUnlock(pin) {
  await vaultRefresh().catch(() => {});   // the PIN may have been changed on another device
  if (!cloud.vault) throw new Error('no vault');
  const { raw, key } = await vaultOpenRaw(pin, cloud.vault); raw.fill(0);
  await vaultKeep(key);
}
// Change the PIN: the vault key stays the same, it is locked again with the new PIN. Documents and files aren't
// touched, so this is one small change to the vault row: it either happens completely or not at all.
async function vaultChange(oldPin, newPin) {
  const old = await vaultRefresh(); if (!old) throw new Error('no vault');
  const { raw, key } = await vaultOpenRaw(oldPin, old);
  try {
    const salt = b64(crypto.getRandomValues(new Uint8Array(16))), bits = await vaultBits(newPin, salt, VAULT_ITER), lock = await aesKey(bits); bits.fill(0);
    const v = { salt, iter: VAULT_ITER, check: old.check, wrap: b64(await sealBytes(lock, raw)) };
    if (!await cloud.api.updateVault(old, v)) { await vaultRefresh().catch(() => {}); throw new Error('changed'); }   // another device changed it first
    cloud.vault = v; await vaultKeep(key);
  } finally { raw.fill(0); }
}
// The key is remembered on this device (it can't be read out of the browser), so the PIN is asked once per device
async function vaultKeep(key) { cloud.key = key; try { await SDB.put('key:' + cloud.user.uid, key); } catch (e) {} }
async function vaultForget() { cloud.key = null; PHOTO_MEM.clear(); try { if (cloud.user) await SDB.del('key:' + cloud.user.uid); } catch (e) {} }
async function vaultRefresh() { const v = await cloud.api.getVault(); if (v) cloud.vault = v; return v; }
const vaultState = () => !cloud.user ? 'off' : cloud.key ? 'open' : cloud.vault ? 'locked' : 'none';
const docsWaiting = () => !cloud.key && ((S.docs || []).length > 0 || cloud.lockedN > 0);

/* ---------- signing in, loading your account ---------- */
function gotoPhase(p) { cloud.phase = p; render(); }
async function onSignedIn(u) {
  if (cloud.user && cloud.user.uid === u.uid && cloud.phase !== 'signin') return;
  liveStop(); cloud.user = u; cloud.connected = true; cloud.phase = 'loading';
  if (await copyOpen(u)) { openApp(); online(); return; }   // signed out by the server earlier with changes still to send
  await copyWipe();   // whatever was here belongs to someone else
  try { cloud.key = (await SDB.get('key:' + u.uid)) || null; } catch (e) { cloud.key = null; }
  await loadAccount();
}
function openApp() {
  cloud.phase = 'ready'; setStatus(navigator.onLine ? 'syncing' : 'offline', '');
  const st = parseRoute(cloud.route || ''); ui = { stack: st || [{ p: 'home' }], q: '' };
  render();
}
function online() { runSync(); liveStart(); checkOldCopy(); }
// Nothing on this device yet: fetch everything from the account, then open the app
async function loadAccount() {
  if (!cloud.user) return;
  if (!navigator.onLine) { gotoPhase('offline'); return; }
  gotoPhase('loading');
  try {
    syncState = newState(); S = cloudEmpty(); COPY.seen = new Map(); COPY.stop = false; cloud.delFiles = [];
    let fresh = false, failed = null;
    await Promise.all([vaultRefresh().catch(() => {}), locked(async () => {
      try { await pullAll({ replace: true }); fresh = !syncState.rows['settings|main']; } catch (e) { failed = e; }
    })]);
    if (failed) throw failed;
    if (fresh) {   // a new account: start with just you
      const nm = (cloud.user.email || '').split('@')[0].replace(/[._\d]+/g, ' ').trim();
      S = cloudEmpty(); S.people.me.name = nm ? nm.replace(/\b\w/g, c => c.toUpperCase()) : 'Me';
    }
    syncState.setup = true;
    cloud.base = structuredClone(toRows(S)); cloud.last = new Date().toISOString();
    cloud.phase = 'ready'; setStatus('synced', '');
    const st = parseRoute(cloud.route || ''); ui = { stack: st || [{ p: 'home' }], q: '' };
    render();
    copySave(); askPersist();
    if (fresh) { await syncNow(); toast('Welcome! Tap your picture to add your name and details.'); }
    liveStart();
    checkOldCopy();
  } catch (e) {
    cloud.err = String(e && (e.message || e)).slice(0, 140);
    gotoPhase(isNetErr(e) ? 'offline' : 'error');
  }
}
function signedOutReset() {
  liveStop(); clearTimeout(syncTimer); clearTimeout(retryTimer);
  cloud.connected = false; cloud.pending = 0; cloud.delFiles = []; cloud.user = null; syncState = null; cloud.key = null; cloud.vault = null; cloud.lockedN = 0; cloud.base = null; cloud.old = null;
  PHOTO_MEM.clear(); S = cloudEmpty(); kc = {}; dataVer++;
  ui = { stack: [{ p: 'home' }], q: '' };
  cloud.status = 'off'; gotoPhase('signin');
}
// Live updates: another device saved something, so pull it in now (short pause, so a burst of changes is one sync)
let liveOff = null, liveTimer = null;
function liveStart() {
  if (liveOff || !cloud.user || !syncState || !syncState.setup || !cloud.api.subscribe) return;
  try {
    liveOff = cloud.api.subscribe(ev => {
      if (ev === 'change') { clearTimeout(liveTimer); liveTimer = setTimeout(() => runSync(), 400); }
      else if (ev === 'live') { if (!cloud.live) { cloud.live = true; runSync(); } }   // also catch anything missed while disconnected
      else if (ev === 'down') cloud.live = false;
      if (ev) setStatus(cloud.status);
    });
  } catch (e) { liveOff = null; }
}
function liveStop() { if (liveOff) { try { liveOff(); } catch (e) {} } liveOff = null; cloud.live = false; clearTimeout(liveTimer); }
// The server ended the sign-in (password changed, session expired). Changes not sent yet stay in the copy for when the
// same person signs in again; otherwise the copy goes.
async function signedOutByServer() {
  if (cloud.pending && COPY.ok) {
    try { await copySave(); COPY.stop = true; await SDB.put('copyInfo', Object.assign({}, await SDB.get('copyInfo'), { out: true })); } catch (e) {}   // out: don't open it without signing in
  } else await copyWipe();
  signedOutReset();
  toast('You’ve been signed out. Sign in again to see your family.');
}
// Sign out: the copy, the session and this device's vault key are removed
async function cloudSignOut() {
  try { if (cloud.user && navigator.onLine && cloud.pending) await syncNow(); } catch (e) {}
  await copyWipe(); await vaultForget();
  try { await remindSignOut(); } catch (e) {}
  try { await cloud.api.signOut(); } catch (e) {}
  try { Object.keys(localStorage).filter(k => k.startsWith('uravu.auth')).forEach(k => localStorage.removeItem(k)); } catch (e) {}   // offline, the client may leave the sign-in behind
  signedOutReset();
}
async function cloudDeleteAccount() {
  const id = cloud.user.uid; clearTimeout(syncTimer);
  await locked(async () => { await cloud.api.deleteAccount(); });
  await copyWipe(); try { await SDB.del('key:' + id); } catch (e) {}
  signedOutReset();
}

/* ---------- a copy saved on this device by the earlier (offline) version ---------- */
async function oldPhotoDbExists() {
  try { if (indexedDB.databases) return (await indexedDB.databases()).some(d => d.name === 'uravu'); } catch (e) {}
  return false;
}
// What the old copy has that the account doesn't
async function checkOldCopy(quiet) {
  let raw = null; try { raw = localStorage.getItem(KEY); } catch (e) {}
  const hasDb = await oldPhotoDbExists();
  if (!raw && !hasDb) { cloud.old = null; return null; }
  let data = null; try { data = JSON.parse(raw); } catch (e) {}
  let photos = {}; if (hasDb) { try { photos = await LOCAL_IDB.all(); } catch (e) {} }
  let notes = null; try { notes = await SDB.get('state:' + cloud.user.uid); } catch (e) {}
  const missing = [];
  if (data && data.people) {
    ensureIds(data);
    for (const [k, r] of toRows(data)) {
      const acc = syncState.rows[k], was = notes && notes.rows && notes.rows[k];
      if (!acc) missing.push(k);   // the account has never had it (not even deleted)
      else if (was && (was.p || was.h !== rowHash(r.data)) && !acc.d && (acc.u || '') <= (was.u || '')) missing.push(k);   // changed here, never sent, not changed since in the account
    }
  }
  let inAccount = new Set(); try { inAccount = new Set(await cloud.api.listFiles()); } catch (e) {}
  const wantPhotos = new Set([...(S.docs || []), ...((data && data.docs) || [])].flatMap(d => d.photos || []));
  const missingPhotos = Object.keys(photos).filter(pid => wantPhotos.has(pid) && !inAccount.has(pid));
  cloud.old = { data, photos, missing, missingPhotos, people: data && data.people ? Object.keys(data.people).length : 0 };
  // Open the page by itself only when the old copy holds something the account lacks; otherwise the Home note is enough
  if (!quiet && (missing.length || missingPhotos.length) && cur0().p !== 'oldcopy') push('oldcopy', {});
  return cloud.old;
}
// Add what's missing to the account
async function oldCopyAdd() {
  const o = cloud.old; if (!o) return;
  const needsKey = o.missingPhotos.length || o.missing.some(k => /^(docs|doc_terms)\|/.test(k));
  if (needsKey && !cloud.key) throw uravuErr('Some of it is documents. Set or enter your vault PIN first (Account › Document vault), then try again.');
  if (o.missing.length) {
    const from = toRows(o.data), cur = toRows(S);
    for (const k of o.missing) cur.set(k, from.get(k));
    S = finishData(fromRows(cur, S)); kc = {}; dataVer++;
    await locked(detect); await syncNow();
    if (cloud.pending) throw uravuErr('Couldn’t save everything to your account. Check the internet and try again.');
  }
  for (const pid of o.missingPhotos) await IDB.put(pid, o.photos[pid]);
  await checkOldCopy(true);
}
function oldCopyDownload() {
  const o = cloud.old; if (!o) return;
  saveFile(`uravu-old-copy-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'uravu', version: 1, savedAt: new Date().toISOString(), data: o.data, photos: o.photos }, null, 1), 'application/json');
}
async function oldCopyRemove() {
  try { localStorage.removeItem(KEY); Object.keys(localStorage).filter(k => k.startsWith('uravu.lastSync.')).forEach(k => localStorage.removeItem(k)); } catch (e) {}
  try { if (cloud.user) await SDB.del('state:' + cloud.user.uid); } catch (e) {}
  await new Promise(res => { try { const r = indexedDB.deleteDatabase('uravu'); r.onsuccess = r.onerror = r.onblocked = () => res(); } catch (e) { res(); } });
  cloud.old = null;
}

/* ---------- start ---------- */
// After Google or an email link, Supabase sends the person back with ?code=… (or an error). Take it off the
// address now, before the app reads its page address.
const authReturn = (() => {
  try {
    const q = new URLSearchParams(location.search), code = q.get('code'), err = q.get('error_description') || q.get('error');
    if (!code && !err) return null;
    ['code', 'error', 'error_code', 'error_description', 'state'].forEach(k => q.delete(k));
    history.replaceState(history.state, '', location.pathname + (String(q) ? '?' + q : '') + location.hash);
    return { code, err };
  } catch (e) { return null; }
})();
if (cloudConfigured()) { cloud.phase = 'connecting'; cloud.route = location.hash; }
async function cloudInit() {
  if (!cloudConfigured()) return;
  const bar = document.createElement('div'); bar.id = 'roBar'; bar.className = 'ro-bar'; bar.hidden = true; bar.setAttribute('role', 'status');
  document.body.appendChild(bar);
  // the copy on this device opens first, with no waiting for the network; the account catches up behind it
  if (!authReturn) {
    let info = null; try { info = await SDB.get('copyInfo'); } catch (e) {}
    if (info && !info.out && await copyOpen({ uid: info.uid, email: info.email })) openApp();
  }
  await connect();
}
// Reach the account: load the client, check the sign-in, then sync. Safe to call again and again.
let connecting = null, listening = false, returned = false;
function connect() {
  if (cloud.connected) return Promise.resolve();
  return connecting || (connecting = connectNow().finally(() => { connecting = null; }));
}
async function connectNow() {
  try {
    if (!cloud.api) {
      if (window.__uravuCloudApi) cloud.api = window.__uravuCloudApi;
      else { if (!window.supabase) await loadScript('vendor/supabase.js'); cloud.api = supabaseApi(); }
    }
    if (authReturn && !returned) {
      returned = true;
      if (authReturn.err) toast('Sign-in didn’t work: ' + authReturn.err);
      if (authReturn.code) { try { await cloud.api.exchange(authReturn.code); } catch (e) { toast('That sign-in link has expired or was opened on another device. Sign in with your password.'); } }
    }
    const u = await cloud.api.session();
    if (!listening) {
      listening = true;
      cloud.api.onAuth((nu, ev) => {
        if (nu && (!cloud.user || cloud.user.uid !== nu.uid)) onSignedIn(nu);
        else if (!nu && cloud.user && ev === 'SIGNED_OUT') signedOutByServer();
      });
    }
    if (u && cloud.phase === 'ready' && cloud.user && cloud.user.uid === u.uid) { cloud.user = u; cloud.connected = true; online(); }
    else if (u) await onSignedIn(u);
    else if (cloud.phase === 'ready') await signedOutByServer();
    else gotoPhase('signin');
  } catch (e) {
    const off = isNetErr(e), msg = String(e && (e.message || e)).slice(0, 140);
    if (cloud.phase === 'ready') { setStatus(off ? 'offline' : 'error', off ? '' : msg); clearTimeout(retryTimer); retryTimer = setTimeout(connect, 15000); return; }
    cloud.err = msg; gotoPhase(off ? 'offline' : 'error');
  }
}
// "Try again" on the screen before the app, and the internet coming back
const retryOpen = () => cloud.connected && cloud.user ? loadAccount() : connect();
window.addEventListener('online', () => {
  if (cloud.phase === 'ready') runSync(); else if (cloud.phase === 'offline' || cloud.phase === 'error') retryOpen();
});
window.addEventListener('offline', () => { if (cloud.phase === 'ready') setStatus('offline'); });
document.addEventListener('visibilitychange', () => {
  if (!cloud.user || cloud.phase !== 'ready') return;
  if (document.visibilityState === 'visible') { runSync(); if (!cloud.live) { liveStop(); liveStart(); } }
  else if (cloud.pending) syncNow();   // going to the background: send anything not yet sent
});
setInterval(() => { if (document.visibilityState === 'visible' && cloud.user && cloud.phase === 'ready') runSync(); }, 120000);
/* ---------- ask the browser to keep this site's data (not clear it when space is low) ---------- */
let persistAsked = false;
function askPersist() {
  if (persistAsked || !navigator.storage || !navigator.storage.persist) return;
  persistAsked = true;
  navigator.storage.persisted().then(p => p || navigator.storage.persist()).catch(() => {});
}

