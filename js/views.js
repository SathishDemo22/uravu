/* Uravu – views: small pieces, Home, People, Dates */
/* ---------- small pieces ---------- */
const HUES = ['#1A56C4','#C5283D','#1E7B3C','#A86400','#7B2CBF','#00707A','#A8246A','#44505C'];
function hue(id) { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) | 0; return HUES[Math.abs(h) % HUES.length]; }
function avatar(p, cls = '') {
  const st = `style="--h:${hue(p.id)}"`;
  if (p.photo) return `<span class="av ${cls}" ${st}><img src="${p.photo}" alt=""></span>`;
  return `<span class="av ${cls}" ${st} aria-hidden="true">${esc((p.name || '?').trim().charAt(0).toUpperCase())}</span>`;
}
function termSmall(k) {
  if (S.settings.lang === 'en') return `<span class="tm en">${esc(k.en)}</span>`;
  return `<span class="tm">${esc(k.custom || k.ta)}</span>`;
}
function termLine(k) {
  const lang = S.settings.lang, ta = k.custom || k.ta;
  if (lang === 'en') return esc(k.en);
  if (lang === 'ta') return `<span class="ta">${esc(ta)}</span>`;
  return `<span class="ta">${esc(ta)}</span> ${esc(k.custom ? '' : k.tl)} (${esc(k.en)})`;
}
// Someone I know myself (not only as a friend's relative or a friend's friend)
function knownDirectly(id) {
  const p = S.people[id];
  if (id === S.me || !SOCIAL[p.circle]) return false;
  if (p.direct) return true;   // I marked them as my own friend/colleague, even if they came in through someone else
  if (addedVia(id)) return false;
  const a = anchorOf(id);
  return a === id || S.people[a].circle !== p.circle;
}
// The people I know only through this person (their family, their friends), not passing through me or other people I know
function groupOf(id) {
  const seen = new Set([id]), q = [id], out = [];
  while (q.length) {
    const x = q.shift();
    for (const [y] of allLinks(x)) {
      if (seen.has(y)) continue; seen.add(y);
      if (y === S.me || S.people[y].circle === 'family' || knownDirectly(y)) continue;
      out.push(y); q.push(y);
    }
  }
  return out;
}
function pplItem(p, n = 0) {
  return `<button class="ppl" data-act="person" data-id="${esc(p.id)}"><span class="avw">${avatar(p)}${n ? `<span class="cnt" aria-label="${n} more linked">+${n}</span>` : ''}</span><span class="nm">${esc(p.name)}</span>${termSmall(kinOf(p.id))}</button>`;
}
function personRow(p, extra = '') {
  const bd = p.dob && !p.dead && hasDay(p.dob) ? nextOcc(p.dob) : null;
  const badge = bd && bd.days <= 14 ? `<span class="badge${bd.days === 0 ? ' hot' : ''}">${bd.days === 0 ? '🎂 Today' : '🎂 ' + bd.days + 'd'}</span>` : '';
  // someone not linked yet: their number says more than “Not linked yet”
  const t2 = !p.circle && p.id !== S.me ? esc(p.phone || 'Not linked yet') : termLine(kinOf(p.id)) + (p.dead ? ', passed away' : '');
  return `<button class="r" data-act="person" data-id="${esc(p.id)}">${avatar(p)}
    <span class="tx"><span class="t1">${esc(p.id === S.me ? p.name + ' (you)' : p.name)}</span><span class="t2">${t2}</span>${extra}</span>${badge}</button>`;
}
let inSheet = false;   // true while a page is being drawn inside a bottom sheet
const bar = (title, right = '') => inSheet
  ? `<header class="bar sheet-bar"><h1>${title}</h1>${right}<button class="icon-btn" data-act="back" aria-label="Close">${ICON.x}</button></header>`
  : ui.stack.length === 1 ? `<header class="bar top"><h1>${title}</h1>${right}</header>`
  : `<header class="bar"><button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button><h1>${title}</h1>${right}</header>`;
// withUndo: the message stays 8 seconds with an Undo button. A new message takes its place, and the earlier one can't be undone after that.
function toast(msg, withUndo) {
  undoDone();
  const t = $('#toast'); t.innerHTML = `<span>${esc(msg)}</span>${withUndo ? '<button data-act="undo">Undo</button>' : ''}`;
  t.classList.add('show'); t.classList.toggle('long', !withUndo && msg.length > 44); t.classList.toggle('has-undo', !!withUndo); clearTimeout(toast.h);
  toast.h = setTimeout(() => { t.classList.remove('show'); undoDone(); }, withUndo ? UNDO_MS : Math.max(2200, msg.length * 60));
}
function circlePeople(c) {
  const list = Object.values(S.people).filter(p => p.id !== S.me && ((p.circle === c && (c === 'family' || knownDirectly(p.id))) || (c !== 'family' && (p.also || []).includes(c))));
  if (c === 'family') return list.sort((a, b) => { const ka = kinOf(a.id), kb = kinOf(b.id); return (kb.gen ?? -9) - (ka.gen ?? -9) || (ka.tk || []).join('.').localeCompare((kb.tk || []).join('.')) || a.name.localeCompare(b.name); });
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

/* ---------- home ---------- */
function pgHome() {
  return `<div class="homebar"><label class="pill">${ICON.search}<input id="q" type="search" placeholder="Search people, உறவு, likes" autocomplete="off" aria-label="Search"></label>
    <button class="me-btn" data-act="go" data-id="settings" aria-label="Settings and my profile">${avatar(S.people[S.me])}<i class="cdot" data-cloud-dot="${cloudDot()}" aria-hidden="true"></i></button></div>
    <div id="homeBody">${homeBody()}</div>`;
}
function homeBody() {
  if (ui.q.trim()) return `${aiAvailable !== false ? `<button class="askrow" data-act="ask-q">${ICON.spark}<span>Ask Uravu: “${esc(ui.q.trim())}”</span></button>` : ''}<div class="rows" style="margin-top:6px">${resultsHTML(ui.q)}</div>`;
  const b = badges();
  const tile = (id, ic, l, n, hint) => `<button data-act="go" data-id="${id}"${n ? ` aria-label="${l}, ${n} ${hint}"` : ''}><span class="ic soft">${ic}${n ? `<span class="dot" aria-hidden="true">${n}</span>` : ''}</span>${l}</button>`;
  let h = comingUp();
  h += `<div class="qa">${tile('dates', ICON.cake, 'Dates', b.today, 'today')}${tile('docs', ICON.doc, 'Documents', b.dues, 'due')}${tile('moi', ICON.rupee, 'Moi')}${tile('connect', ICON.link, 'Connected')}</div>`;
  h += homeNote();
  if (aiAvailable !== false) h += `<button class="askbar" data-act="go" data-id="ask">${ICON.spark}<span><b>Ask Uravu</b><small>“What does Amma like?” “Whose birthday is next?”</small></span></button>`;
  for (const [c, label, ta] of CIRCLES) {
    const list = circlePeople(c), many = list.length > 8;
    if (!list.length && c !== 'family') continue;   // an empty group stays off Home; ＋ adds people to it
    h += `<div class="sh"><h2>${label}<span class="sub ta">${ta}</span></h2>${many ? `<button data-act="go" data-id="people" data-f="${c}">See all ${list.length}</button>` : ''}</div>`;
    h += `<div class="grid">${(many ? list.slice(0, 8) : list).map(p => pplItem(p, c === 'family' ? 0 : groupOf(p.id).length)).join('')}`;
    if (!many) h += `<button class="ppl" data-act="new" data-id="" data-circle="${c}"><span class="av add">${ICON.plus}</span><span class="nm">Add</span></button>`;
    h += `</div>`;
  }
  return h;
}
// One list of everything that needs you soon: birthdays and other dates, your functions, and renewals. The nearest 4 show first.
const HOME_ROWS = 4;
function comingUp() {
  const row = (days, soon, act, id, pic, t1, t2, when) => ({ days, html: `<button class="r${soon ? ' soon' : ''}" ${act} data-id="${esc(id)}"><span class="pic">${pic}</span><span class="tx"><span class="t1">${esc(t1)}</span><span class="t2">${esc(t2)}</span></span><span class="when">${when}</span></button>` });
  const rows = upcoming().filter(x => x.days <= 30).map(upRow);
  for (const f of S.funcs || []) {
    const d = f.on ? daysUntil(f.on) : -1; if (d < 0 || d > 60) continue;
    const st = funcStats(f);
    rows.push(row(d, d <= 14, 'data-act="func"', f.id, `<span class="docic">${funcIcon(f)}</span>`, f.title, `${st.inv} of ${st.n} invited${st.yes ? ', ' + st.yes + ' coming' : ''}`, whenTxt(d)));
  }
  const dues = allDues().filter(x => x.days <= 60), late = dues.filter(x => x.days < 0);
  // several overdue renewals share one row, so they never push today's birthday off the list
  if (late.length > 1) rows.push(row(0.5, true, 'data-act="go" data-f="due"', 'docs', `<span class="docic">${ICON.doc}</span>`, `${late.length} renewals overdue`, [...new Set(late.map(x => dt(x.d).label))].join(', '), 'Overdue'));
  for (const x of late.length > 1 ? dues.filter(x => x.days >= 0) : dues)
    rows.push(row(x.days < 0 ? 0.5 : x.days, isDueSoon(x.d, x), 'data-act="doc"', x.d.id, `<span class="docic">${dt(x.d).icon}</span>`, dt(x.d).label + (x.d.f.vehicle ? ' ' + x.d.f.vehicle : ''), `${ownerName(x.d)}, ${x.label}`, x.days < 0 ? 'Overdue' : whenTxt(x.days)));
  if (!rows.length) return '';
  rows.sort((a, b) => a.days - b.days);
  const all = !!cur().all, extra = rows.length - HOME_ROWS;
  return `<section id="soon"><div class="sh"><h2>Coming up</h2>${extra > 0 ? `<button data-act="home-more" aria-expanded="${all}">${all ? 'Show less' : `Show ${extra} more`}</button>` : ''}</div>
    <div class="rows">${(all ? rows : rows.slice(0, HOME_ROWS)).map(x => x.html).join('')}</div></section>`;
}
// At most one small line on Home, the most important first. The old copy leads because this is its only link; the rest are in Settings too.
function homeNote() {
  const line = (act, id, icon, text, b) => `<button class="hnote" data-act="${act}" data-id="${id}"><span aria-hidden="true">${icon}</span><span>${text} <b>${b}</b></span></button>`;
  if (cloud.user) {   // online: the account is the copy; only nudge about the vault and an old copy on this device
    if (cloud.old) return line('go', 'oldcopy', '📦', 'An old copy is still on this device.', 'Check it');
    if (docsWaiting()) return cloud.vault ? line('go', 'account', '🔒', 'Documents are locked on this device.', 'Enter PIN') : line('go', 'account', '🔒', 'Documents need a vault PIN.', 'Set PIN');
  }
  else if (needsBackup()) return line('go', 'settings', '💾', 'Saved only on this phone.', 'Back up now');
  const n = noGender().length;
  if (n) return line('go', 'genders', '✏️', `${n} without gender, so some Tamil words may be wrong.`, 'Fix');
  return installEvt ? line('install', '', '📲', 'Uravu can open like an app.', 'Install') : '';
}
function hl(text, q) {
  const s = String(text), i = s.toLowerCase().indexOf(q);
  if (i < 0) return esc(s);
  return esc(s.slice(0, i)) + '<mark>' + esc(s.slice(i, i + q.length)) + '</mark>' + esc(s.slice(i + q.length));
}
function resultsHTML(raw) {
  const q = raw.trim().toLowerCase(), res = [];
  for (const p of Object.values(S.people)) {
    const k = kinOf(p.id), hits = [];
    const f = (label, val) => { if (val && String(val).toLowerCase().includes(q)) hits.push([label, val]); };
    f('Name', p.name); f('Tamil name', p.tamilName); f('Nickname', p.nickname);
    f('Relation', k.ta); f('Relation', k.tl); f('Relation', k.en); f('Relation', k.desc); f('You call them', p.callAs);
    CIRCLES.forEach(c => { if (c[0] === p.circle || (p.also || []).includes(c[0])) { f('Circle', c[1]); f('Circle', c[2]); } });
    (p.groups || []).forEach(g => f('Group', g));
    (p.likes || []).forEach(l => { if ((l.cat + ' ' + l.val).toLowerCase().includes(q)) hits.push([l.cat, l.val]); });
    f('Phone', p.phone); f('How you met', p.metHow); f('Notes', p.notes);
    S.events.filter(e => e.people.includes(p.id)).forEach(e => { f('Date', e.title); f('Date', e.note); });
    if (hits.length) res.push({ p, hits, score: hits[0][0] === 'Name' ? 0 : 1 });
  }
  res.sort((a, b) => a.score - b.score || a.p.name.localeCompare(b.p.name));
  const docHTML = funcResults(q) + docResults(q);
  if (!res.length) return docHTML ? docHTML.replace(/<p class="subh" style="margin:12px 0 0">People<\/p>$/, '') : `<p class="empty">No one matches “${esc(raw.trim())}”. <button class="link-btn" data-act="new" data-id="">Add someone new</button></p>`;
  return docHTML + res.map(r => {
    const seen = new Set(), lines = [];
    for (const [l, v] of r.hits) { if (l === 'Name' || l === 'Relation' || seen.has(l + v)) continue; seen.add(l + v); lines.push(`<span class="t2 hit">${esc(l)}: ${hl(v, q)}</span>`); if (lines.length >= 2) break; }
    return personRow(r.p, lines.join(''));
  }).join('');
}

/* ---------- people, dates, family ---------- */
function pgPeople(c) {
  const f = c.f || 'all';
  const groups = [...new Set(Object.values(S.people).flatMap(p => p.groups || []))].sort();
  const chip = (id, label) => `<button class="chip" data-act="filter" data-id="${esc(id)}" aria-pressed="${f === id}">${label}</button>`;
  let list = Object.values(S.people);
  if (f.startsWith('g:')) list = list.filter(p => (p.groups || []).includes(f.slice(2)));
  else if (f !== 'all') list = list.filter(p => p.circle === f || (p.also || []).includes(f));
  // people brought in from contacts and not linked to anyone yet get their own list at the bottom
  const unl = f === 'all' ? list.filter(p => p.id !== S.me && !p.circle) : [];
  if (f === 'all') list = list.filter(p => p.id === S.me || p.circle);
  list.sort((a, b) => (a.id === S.me ? -1 : b.id === S.me ? 1 : a.name.localeCompare(b.name)));
  unl.sort((a, b) => a.name.localeCompare(b.name));
  const unlSec = f !== 'all' ? '' : `<section class="unl" id="unl">
    ${unl.length ? `<h3>Not linked yet <span class="n">${unl.length}</span></h3><p class="hint-line">Open someone to say who they are. They move up into your family or friends once they’re linked.</p>
      <div class="rows">${unl.map(p => personRow(p)).join('')}</div>` : ''}
    ${importBtn()}</section>`;
  return bar('People', `<span class="bar-btns">${importBtn(true)}<button class="icon-btn" data-act="new" data-id="" aria-label="Add person">${ICON.addPerson}</button></span>`) +
    `<div class="chips">${chip('all', 'Everyone')}${CIRCLES.map(x => chip(x[0], x[1])).join('')}${groups.map(g => chip('g:' + g, esc(g))).join('')}</div>
    <div class="rows">${!list.length ? `<p class="empty">No one here yet.</p>` : SOCIAL[f] ? (() => {
      // friends/colleagues: each person I know, with the people I know through them tucked underneath
      const shown = new Set(), out = [];
      for (const p of list.filter(p => knownDirectly(p.id))) {
        shown.add(p.id); out.push(personRow(p));
        const g = groupOf(p.id).filter(id => !shown.has(id));
        if (g.length) { g.forEach(id => shown.add(id)); out.push(`<div class="sub"><p class="subh" style="margin:4px 0 0">Through ${esc(p.name)}</p>${g.map(id => personRow(S.people[id])).join('')}</div>`); }
      }
      const rest = list.filter(p => !shown.has(p.id));
      return out.join('') + rest.map(p => personRow(p)).join('');
    })() : list.map(p => personRow(p)).join('')}</div>${unlSec}`;
}
function pgDates(c) {
  const tab = c.tab || 'up';
  const chip = (id, label) => `<button class="chip" data-act="tab" data-id="${id}" aria-pressed="${tab === id}">${label}</button>`;
  const body = tab === 'up'
    ? (() => { const up = upcoming(); return up.length ? up.map(x => dateRow(x)).join('') + calCard() : `<p class="empty">No yearly dates yet. Add birthdays to people, or add an anniversary.</p>`; })()
    : tab === 'life' ? timelineHTML()
    : (() => { const once = S.events.filter(e => !recurs(e) && e.on).sort((a, b) => b.on.localeCompare(a.on)); return once.length ? once.map(momentRow).join('') : `<p class="empty">Save one-time moments here, like someone’s first day at work.</p>`; })();
  return bar('Dates', `<button class="icon-btn" data-act="event-new" data-id="" aria-label="Add date">${ICON.addDate}</button>`) +
    `<div class="chips">${chip('up', 'Every year')}${chip('once', 'Moments')}${chip('life', 'Timeline')}</div><div class="rows">${body}</div>`;
}
// The family's story: births, weddings, moments, functions held and passings, newest year first.
// Only you and your family, and only what has a year and has already happened.
const inStory = id => id === S.me || S.people[id]?.circle === 'family';
const tlWho = id => id === S.me ? 'You' : S.people[id]?.name;
const isWedding = e => e.type === 'anniversary' && e.people.filter(id => S.people[id]).length === 2;
// Age on a date, from a birth date; null when either year isn't known. Without a day and month it counts whole years.
function ageAt(dob, on) {
  const b = dparts(dob), d = dparts(on); if (!b?.y || !d?.y) return null;
  return d.y - b.y - (b.m && d.m && (d.m < b.m || (d.m === b.m && d.d < b.d)) ? 1 : 0);
}
// Adds a timeline row to list when the date has a year and isn't in the future
function tlAdd(list, on, o) {
  const p = dparts(on); if (!p || !p.y) return;
  const t = today(), key = `${p.y}-${pad(p.m)}-${pad(p.d)}`;
  if (key > `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`) return;
  list.push(Object.assign({ p, key, on }, o));
}
function tlRow(x) {
  return `<button class="r" data-act="${x.act}" data-id="${esc(x.id)}">${calBox(x.p)}
      <span class="tx"><span class="t1">${x.ic} ${esc(x.t1)}</span>${x.t2 ? `<span class="t2">${x.t2}</span>` : ''}</span></button>`;
}
function timeline() {
  const list = [], add = (on, o) => tlAdd(list, on, o), who = tlWho;
  for (const p of Object.values(S.people)) {
    if (!inStory(p.id)) continue;
    const rel = p.id === S.me ? '' : termLine(kinOf(p.id));
    add(p.dob, { ic: '👶', t1: p.id === S.me ? 'You were born' : `${p.name} was born`, t2: rel, act: 'person', id: p.id });
    if (p.dead) {
      const age = ageAt(p.dob, p.dod);
      add(p.dod, { ic: '🕯️', t1: `${p.name} passed away`, t2: [rel, age > 0 ? `aged ${age}` : ''].filter(Boolean).join(', '), act: 'person', id: p.id });
    }
  }
  for (const e of S.events) {
    if (e.people.length && !e.people.some(inStory)) continue;
    const names = e.people.map(who).filter(Boolean);
    const wed = isWedding(e);
    add(e.on, { ic: wed ? '💍' : e.type === 'milestone' ? '⭐' : '📌', t1: wed ? `${names.join(' & ')} got married` : e.title,
      t2: esc(wed ? e.title : names.join(', ')), act: 'event-edit', id: e.id });
  }
  for (const f of S.funcs || []) add(f.on, { ic: funcIcon(f), t1: f.title, t2: esc(f.venue || ''), act: 'func', id: f.id });
  return list.sort((a, b) => b.key.localeCompare(a.key));
}
// You and your family whose birthday has no year, so they can't be placed on the timeline. Elders first.
function missingYears() {
  const fam = [S.people[S.me], ...circlePeople('family')];
  return fam.filter(p => p && !hasYear(p.dob));
}
function missingHTML() {
  const list = missingYears(); if (!list.length) return '';
  const row = p => { const dm = hasDay(p.dob) ? fmtDate(p.dob) : '';
    return `<button class="r" data-act="add-year" data-id="${esc(p.id)}">${avatar(p)}
      <span class="tx"><span class="t1">${esc(p.id === S.me ? 'You' : p.name)}</span><span class="t2">${p.id === S.me ? '' : termLine(kinOf(p.id)) + ', '}${dm ? `born ${esc(dm)}, year not saved` : 'no birthday saved'}</span></span>
      <span class="when add">＋ Year</span></button>`; };
  const first = list.slice(0, 5), rest = list.slice(5);
  return `<section class="tl-miss" id="tlMiss"><h3>Missing from the story <span class="n">${list.length}</span></h3>
    <p class="hint-line">Their birthday has no year, so they aren’t on the timeline yet. Even a guess of the year helps.</p>
    <div class="rows">${first.map(row).join('')}</div>
    ${rest.length ? `<details><summary>Show ${rest.length} more</summary><div class="rows">${rest.map(row).join('')}</div></details>` : ''}</section>`;
}
function timelineHTML() {
  const list = timeline(), ty = today().getFullYear();
  if (!list.length) return `<p class="empty">Add birthdays with the year, weddings and moments, and your family’s story shows up here, year by year.</p>${missingHTML()}`;
  let h = '', year = null;
  for (const x of list) {
    if (x.p.y !== year) {
      year = x.p.y; const ago = ty - year;
      h += `<h3 class="subh tl-year">${year}<span>${ago <= 0 ? 'This year' : ago === 1 ? '1 year ago' : ago + ' years ago'}</span></h3>`;
    }
    h += tlRow(x);
  }
  return h + missingHTML();
}
// One person's life, oldest first: born, married, children born, moments, parents and spouse passing, passed away.
// Each row says how old they were, when both years are known.
function lifeOf(id) {
  const p = S.people[id], isMe = id === S.me, list = [];
  const kinFrom = o => { const saved = EGO; try { EGO = id; return termLine(kinOf(o)); } finally { EGO = saved; } };
  const add = (on, o) => {
    const a = ageAt(p.dob, on), when = a === null || a < 0 || on === p.dob ? '' : `${isMe ? 'You' : p.name} ${isMe ? 'were' : 'was'} ${a}`;
    tlAdd(list, on, Object.assign(o, { t2: [o.t2, when].filter(Boolean).join(', ') }));
  };
  add(p.dob, { ic: '👶', t1: 'Born', act: 'qf-open', id: 'dob' });
  for (const e of S.events.filter(e => e.people.includes(id))) {
    if (isWedding(e)) { const o = e.people.find(x => x !== id); add(e.on, { ic: '💍', t1: `Married ${o === S.me ? 'you' : S.people[o].name}`, act: 'event-edit', id: e.id }); }
    else add(e.on, { ic: e.type === 'milestone' ? '⭐' : '📌', t1: e.title, t2: esc(e.people.filter(x => x !== id).map(tlWho).filter(Boolean).join(', ')), act: 'event-edit', id: e.id });
  }
  const kids = S.edges.filter(e => e.type === 'parent' && e.parent === id).map(e => e.child);
  for (const k of new Set(kids)) { const c = S.people[k]; if (c) add(c.dob, { ic: '👶', t1: `${k === S.me ? 'You were' : c.name + ' was'} born`, t2: kinFrom(k), act: 'person', id: k }); }
  const parents = S.edges.filter(e => e.type === 'parent' && e.child === id).map(e => e.parent);
  for (const o of new Set([...parents, ...spousesOf(id)])) { const q = S.people[o]; if (q && q.dead) add(q.dod, { ic: '🕯️', t1: `${q.name} passed away`, t2: kinFrom(o), act: 'person', id: o }); }
  if (p.dead) add(p.dod, { ic: '🕯️', t1: 'Passed away', act: 'qf-open', id: 'dod' });
  return list.sort((a, b) => a.key.localeCompare(b.key));
}
// The card on a person's page; only when there is more than a birth to show
function lifeCard(id) {
  const list = lifeOf(id), p = S.people[id];
  if (list.length < 2) return '';
  return `<section class="card" id="lifeCard"><h3>${id === S.me ? 'Your life' : esc(p.name) + '’s life'}</h3><div class="rows">${list.map(tlRow).join('')}</div></section>`;
}
const GEN_LABEL = g => ({ 3:['Great-grandparents','கொள்ளு தாத்தா பாட்டி'], 2:['Grandparents','தாத்தா பாட்டி'], 1:['Parents’ generation','பெற்றோர் தலைமுறை'],
  0:['Your generation','உங்கள் தலைமுறை'], '-1':['Children’s generation','பிள்ளைகள்'], '-2':['Grandchildren','பேரப்பிள்ளைகள்'], '-3':['Great-grandchildren','கொள்ளுப் பேரப்பிள்ளைகள்'], '-4':['Great-great-grandchildren','எள்ளுப் பேரப்பிள்ளைகள்'] }[g] || [g > 0 ? 'Elders' : 'Younger generations', '']);
