/* Uravu – reminders: put dates in a calendar, and a morning notification on the days something is coming up */
/* ---------- calendar ---------- */
const ymdOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isLeapDay = on => /-02-29$/.test(String(on));
// 29 February comes on the last day of February in other years (the plain yearly rule would skip 3 years in 4)
const yearlyRule = on => 'RRULE:FREQ=YEARLY' + (isLeapDay(on) ? ';BYMONTH=2;BYMONTHDAY=-1' : '');
// the first day the calendar entry starts on: the next time it comes round (a leap-day birthday keeps its own date)
function calStart(x) {
  if (!x.yearly) return x.on;
  if (!isLeapDay(x.on)) return ymdOf(nextOcc(x.on).date);
  if (hasYear(x.on)) return x.on;
  const t = today(); let d = new Date(t.getFullYear(), 2, 0);   // 29 Feb with no year: the next last day of February
  if (d < t) d = new Date(t.getFullYear() + 1, 2, 0);
  return ymdOf(d);
}
function calTitle(x) {
  if (x.kind === 'birthday') return x.people[0] === S.me ? 'My birthday' : `${S.people[x.people[0]]?.name || ''}’s birthday`;
  return x.title;
}
// Google Calendar's "add event" page, filled in. Yearly dates repeat every year.
function gcalDate(x) {
  const on = calStart(x), q = new URLSearchParams({ action: 'TEMPLATE', text: calTitle(x), dates: on.replace(/-/g, '') + '/' + addDays(on, 1).replace(/-/g, ''), details: 'From Uravu' + (x.note ? '. ' + x.note : '') });
  if (x.yearly) q.set('recur', yearlyRule(x.on));
  return 'https://calendar.google.com/calendar/render?' + q;
}
const gcalBtn = (x, label) => `<a class="btn-s calbtn" href="${esc(gcalDate(x))}" target="_blank" rel="noopener">📅 ${esc(label || 'Add to Google Calendar')}</a>`;

/* One .ics file with every date: opens in Apple Calendar, Outlook, and Google Calendar on a computer
   (Settings › Import). Each entry keeps the same UID, so importing a newer file updates entries instead of doubling them. */
const icsEsc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function icsFold(line) {   // lines may be at most 75 bytes; longer ones continue on the next line after a space
  const enc = new TextEncoder(), out = []; let cur = '', n = 0;
  for (const ch of line) { const b = enc.encode(ch).length; if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; n = 0; } cur += ch; n += b; }
  out.push(cur); return out.join('\r\n ');
}
// an alarm at 9 in the morning, `days` days before an all-day entry
const icsAlarm = (days, text) => ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEsc(text), 'TRIGGER:' + (days > 0 ? `-P${days - 1}DT15H` : 'PT9H'), 'END:VALARM'];
function icsText() {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''), lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Uravu//Dates//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Uravu dates'];
  const add = (uid, title, on, yearly, remind, note) => {
    lines.push('BEGIN:VEVENT', 'UID:' + uid + '@uravu', 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + on.replace(/-/g, ''), 'DTEND;VALUE=DATE:' + addDays(on, 1).replace(/-/g, ''), 'SUMMARY:' + icsEsc(title), 'TRANSP:TRANSPARENT');
    if (yearly) lines.push(yearlyRule(on));
    if (note) lines.push('DESCRIPTION:' + icsEsc(note));
    if (remind > 0) lines.push(...icsAlarm(remind, title));
    lines.push(...icsAlarm(0, title), 'END:VEVENT');
  };
  let n = 0;
  for (const x of allDates()) {
    if (x.yearly ? !hasDay(x.on) : !hasDay(x.on) || !hasYear(x.on) || daysUntil(x.on) < 0) continue;   // a calendar needs a day
    const uid = x.id ? 'event-' + x.id : (x.kind === 'birthday' ? 'dob-' : 'dod-') + x.people[0];
    add(uid, calTitle(x), calStart(x), x.yearly, x.remind ?? 3, x.note || ''); n++;
  }
  for (const x of allDues()) {
    if (x.days < 0) continue;
    const t = dt(x.d).label + (x.d.f.vehicle ? ' ' + x.d.f.vehicle : ''), l = x.label.toLowerCase();
    const title = `Renew ${t}${t.toLowerCase().includes(l) ? '' : ` (${l})`}${x.d.owner === S.me ? '' : ` for ${ownerName(x.d)}`}`;
    add(`doc-${x.d.id}-${x.key}`, title, x.date, false, remindOf(x.d), ''); n++;
  }
  lines.push('END:VCALENDAR');
  return { text: lines.map(icsFold).join('\r\n') + '\r\n', n };
}
function saveIcs() {
  const { text, n } = icsText();
  if (!n) { toast('No dates to add yet'); return; }
  saveFile('uravu-dates.ics', text, 'text/calendar;charset=utf-8');
  toast(`Saved ${n} date${n === 1 ? '' : 's'}. Open the file to add them to your calendar.`);
}
const calCard = () => `<div class="calcard"><button class="plain-btn" data-act="cal-ics">📅 Add all dates to your calendar</button>
  <p class="hint-line" style="margin-top:6px;font-size:.8125rem">Saves one file with every birthday, anniversary, remembrance day and renewal. Opens in Apple Calendar and Outlook; for Google Calendar, import it on a computer, or use “Add to Google Calendar” on each date. Save it again after you add dates.</p></div>`;

/* ---------- morning notifications on this device ---------- */
/* The phone subscribes to its browser's push service and saves that address in push_devices. Every morning the
   uravu-reminders Edge Function works out what's coming up and sends one note. Document due dates are encrypted,
   so a phone with the vault open copies just the dates into push_prefs.doc_dues. */
const rmd = { loaded: false, busy: false, on: false, hour: 8, prefs: null, err: '' };
const RMD_HOURS = [6, 7, 8, 9, 10];
const rmdConfigured = () => !!(cloud.user && cloud.api && cloud.api.remindPrefs && CLOUD_CFG.vapidPublicKey);
const rmdSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const rmdTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'; } catch (e) { return 'Asia/Kolkata'; } };
const swReady = () => Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), 6000))]);
const vapidKey = () => unb64(CLOUD_CFG.vapidPublicKey.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(CLOUD_CFG.vapidPublicKey.length / 4) * 4, '='));
const hourTxt = h => h === 12 ? '12 noon' : h < 12 ? `${h} AM` : `${h - 12} PM`;

// What this device and account have now. Runs once, when Settings is first opened.
async function rmdLoad() {
  if (rmd.loaded || rmd.busy || !rmdConfigured() || !rmdSupported()) return;
  rmd.busy = true;
  try {
    const reg = await swReady(), sub = reg && await reg.pushManager.getSubscription();
    rmd.prefs = (await cloud.api.remindGet()) || null;
    if (rmd.prefs) rmd.hour = rmd.prefs.hour;
    rmd.on = !!sub && Notification.permission === 'granted';
    if (rmd.on) await cloud.api.remindDevice(sub.toJSON());   // heals a device row removed by sign-out elsewhere
    rmd.loaded = true; rmd.err = '';
  } catch (e) { rmd.err = isNetErr(e) ? 'You’re offline.' : 'Couldn’t check reminders.'; }
  finally { rmd.busy = false; if (cur().p === 'settings') rerender(); }
}
async function rmdSubscribe(reg) {
  const opts = { userVisibleOnly: true, applicationServerKey: vapidKey() };
  try { return await reg.pushManager.subscribe(opts); }
  catch (e) {   // an old subscription made with a different key: drop it and try once more
    const old = await reg.pushManager.getSubscription(); if (!old) throw e;
    await old.unsubscribe(); return reg.pushManager.subscribe(opts);
  }
}
async function rmdEnable() {
  if (rmd.busy) return;
  // ask first, while the tap still counts as the person's own action
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast(perm === 'denied' ? 'Notifications are blocked for Uravu. Allow them in your phone’s settings.' : 'Reminders stay off'); rerender(); return; }
  rmd.busy = true; rerender();
  try {
    const reg = await swReady(); if (!reg) throw uravuErr('Open Uravu from its https:// address (or the installed app) to get reminders.');
    const sub = (await reg.pushManager.getSubscription()) || await rmdSubscribe(reg);
    await cloud.api.remindDevice(sub.toJSON());
    const p = { hour: rmd.hour, tz: rmdTz() }, dues = rmdDues(); if (dues) p.doc_dues = dues;
    await cloud.api.remindPrefs(p);
    rmd.prefs = Object.assign({ doc_dues: [] }, rmd.prefs || {}, p);
    rmd.on = true; rmd.loaded = true; rmd.err = '';
    toast(`Reminders on. You’ll get a note around ${hourTxt(rmd.hour)} when something is coming up.`);
  } catch (e) { toast(e.uravu ? e.message : isNetErr(e) ? 'You’re offline. Try again when you’re online.' : 'Couldn’t switch reminders on. Try again.'); }
  finally { rmd.busy = false; rerender(); }
}
async function rmdDisable(quiet) {
  try {
    const reg = rmdSupported() && await swReady(), sub = reg && await reg.pushManager.getSubscription();
    if (sub) { const ep = sub.endpoint; await sub.unsubscribe(); if (cloud.user && cloud.api && cloud.api.remindDeviceDel) await cloud.api.remindDeviceDel(ep); }
    rmd.on = false;
    if (!quiet) toast('Reminders off on this device');
  } catch (e) { if (!quiet) toast('Couldn’t switch reminders off. Try again.'); }
  if (!quiet) rerender();
}
async function rmdSetHour(h) {
  const was = rmd.hour; rmd.hour = h; rerender();
  try { await cloud.api.remindPrefs({ hour: h, tz: rmdTz() }); if (rmd.prefs) rmd.prefs.hour = h; }
  catch (e) { rmd.hour = was; rerender(); toast('Couldn’t save the time. Try again.'); }
}
async function rmdTest() {
  try { const r = await cloud.api.remindTest(); toast(r && r.sent ? 'Sent. It should appear in a few seconds.' : 'No device to send to. Switch reminders off and on again.'); }
  catch (e) { toast(isNetErr(e) ? 'You’re offline.' : 'Couldn’t send. The reminder service may not be set up yet.'); }
}
// Signing out: this device stops getting the account's reminders
const remindSignOut = () => rmdDisable(true).then(() => { rmd.loaded = false; rmd.prefs = null; rmd.hour = 8; });

/* Document due dates for the server. null = can't tell from here (the vault is locked on this device). */
function rmdDues() {
  if (!cloud.user || cloud.lockedN || !(cloud.key || vaultState() === 'none')) return null;
  return allDues().slice(0, 200).map(x => ({ on: x.date, remind: remindOf(x.d), what: dt(x.d).label, label: x.label, owner: x.d.owner }));
}
// After every save: if the account has reminders and the document dates changed, send the new list (a few seconds later)
let rmdTimer = null;
function remindAfterSave() {
  if (!rmdConfigured()) return;
  clearTimeout(rmdTimer); rmdTimer = setTimeout(rmdSyncDues, 3000);
}
async function rmdSyncDues() {
  const dues = rmdDues(); if (!dues || !rmdConfigured()) return;
  try {
    if (rmd.prefs === null) rmd.prefs = (await cloud.api.remindGet()) || false;
    if (!rmd.prefs) return;   // reminders were never switched on for this account
    if (JSON.stringify(dues) === JSON.stringify(rmd.prefs.doc_dues || [])) return;
    await cloud.api.remindPrefs({ doc_dues: dues }); rmd.prefs.doc_dues = dues;
  } catch (e) { rmd.prefs = null; }   // try again after the next save
}

/* ---------- the row in Settings ---------- */
function remindRow() {
  if (!rmdConfigured()) return '';
  const head = `<span>Morning reminders <span class="hint">One note on the mornings a birthday, anniversary, remembrance day or renewal is coming up</span></span>`;
  if (!rmdSupported()) return `<div class="fld">${head}<p class="muted" style="margin:0">${isIOS() && !isStandalone() ? 'On iPhone, install Uravu first: tap Share, then “Add to Home Screen”. Then open Uravu from the Home Screen and switch reminders on here.' : 'This browser can’t show reminders. Try Chrome, or install Uravu as an app.'}</p></div>`;
  if (!rmd.loaded) { if (!rmd.err) setTimeout(rmdLoad, 0); return `<div class="fld">${head}<p class="muted" style="margin:0">${esc(rmd.err || 'Checking…')}</p>${rmd.err ? '<button class="link-btn" data-act="rmd-retry">Try again</button>' : ''}</div>`; }
  if (Notification.permission === 'denied') return `<div class="fld">${head}<p class="muted" style="margin:0">Notifications are blocked for Uravu. Allow them in your phone’s settings (Apps › Chrome › Notifications, or Site settings), then come back here.</p></div>`;
  const sb = (act, v, l, on) => `<button data-act="${act}" data-id="${v}" aria-pressed="${on}"${rmd.busy ? ' disabled' : ''}>${l}</button>`;
  return `<div class="fld">${head}<div class="seg">${sb('rmd-on', '1', 'On', rmd.on)}${sb('rmd-off', '0', 'Off', !rmd.on)}</div>
    ${rmd.on ? `<span class="hint" style="margin-top:10px">Around</span><div class="seg">${RMD_HOURS.map(h => sb('rmd-hour', h, hourTxt(h), rmd.hour === h)).join('')}</div>
    <button class="link-btn" data-act="rmd-test">Send a test now</button>` : ''}</div>`;
}
Object.assign(H, {
  'cal-ics': () => saveIcs(),
  'rmd-on': () => { if (!rmd.on) rmdEnable(); },
  'rmd-off': () => { if (rmd.on) rmdDisable(); },
  'rmd-hour': id => rmdSetHour(Number(id)),
  'rmd-test': () => rmdTest(),
  'rmd-retry': () => { rmd.err = ''; rerender(); },
});
