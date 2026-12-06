// Uravu – what goes in one person's morning reminder. Plain JavaScript with no imports, so the Edge Function
// (Deno) and the tests (Node) both use this same file. It follows the app's own rules (js/data.js):
// birthdays remind 7 days ahead, remembrance days 3, saved dates use their own "Remind me", documents their own.
// A date is mentioned twice: on its reminder day ("In 7 days") and on the day itself ("Today").

const DAY = 864e5;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// a date is 'YYYY-MM-DD', or '--MM-DD' when the year isn't known (y is then 0); a year alone ('1990') can't remind
const parse = on => { const s = String(on); if (s.startsWith('--')) { const [m, d] = s.slice(2).split('-').map(Number); return { y: 0, m, d }; } const [y, m, d] = s.split('-').map(Number); return { y, m, d }; };
const utc = (y, m, d) => Date.UTC(y, m - 1, d);   // month overflow (29 Feb in a short year) rolls on like the app's Date
const valid = on => /^\d{4}-\d{2}-\d{2}$/.test(String(on || ''));
const validDay = on => valid(on) || /^--\d{2}-\d{2}$/.test(String(on || ''));   // enough to come round every year

// days from today to the next time this month/day comes round, and how many years it will be
export function nextOcc(on, today) {
  const a = parse(on), t = parse(today), t0 = utc(t.y, t.m, t.d);
  let y = t.y, n = utc(y, a.m, a.d);
  if (n < t0) n = utc(++y, a.m, a.d);
  return { days: Math.round((n - t0) / DAY), years: a.y ? y - a.y : 0, date: n };
}
const daysTo = (on, today) => { const a = parse(on), t = parse(today); return Math.round((utc(a.y, a.m, a.d) - utc(t.y, t.m, t.d)) / DAY); };
const when = n => n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`;
const dayTxt = ms => { const d = new Date(ms); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
const lead = (v, dflt) => { const n = Number(v ?? dflt); return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 366) : dflt; };
// “renew Vehicle insurance (own damage cover) for Selvam”: the due date's label only when it adds something
export function renewTxt(what, label, owner) {
  const w = String(what || 'a document'), l = String(label || '').toLowerCase();
  return `renew ${w}${l && !w.toLowerCase().includes(l) ? ` (${l})` : ''}${owner ? ` for ${owner}` : ''}`;
}
const hit = (days, remind) => days === 0 || (remind > 0 && days === remind);

// people: { id: data }, events: [data], docDues: [{ on, remind, what, label, owner }], me: id, today: 'YYYY-MM-DD' (the user's local date)
export function digest({ people = {}, events = [], docDues = [], me = '', today }) {
  const items = [], name = id => id === me ? 'You' : (people[id] && people[id].name) || '';
  for (const [id, p] of Object.entries(people)) {
    if (!p) continue;
    if (p.dob && !p.dead && validDay(p.dob)) {
      const x = nextOcc(p.dob, today);
      if (hit(x.days, 7)) {
        const who = id === me ? 'Your birthday' : `${p.name}’s birthday`;
        items.push({ days: x.days, text: `${when(x.days)}: ${who}${x.years > 0 && id !== me ? `, turns ${x.years}` : ''} 🎂${x.days ? ` (${dayTxt(x.date)})` : ''}`, open: 'dates' });
      }
    }
    if (p.dead && p.dod && validDay(p.dod)) {
      const x = nextOcc(p.dod, today);
      if (hit(x.days, 3)) items.push({ days: x.days, text: `${when(x.days)}: ${p.name}’s remembrance day${x.years > 0 ? `, ${x.years} year${x.years === 1 ? '' : 's'}` : ''}${x.days ? ` (${dayTxt(x.date)})` : ''}`, open: 'dates' });
    }
  }
  for (const e of events) {
    if (!e || !e.title || !(e.yearly ? validDay(e.on) : valid(e.on))) continue;
    const r = lead(e.remind, 3);
    let days, years = 0, date;
    if (e.yearly) { const x = nextOcc(e.on, today); days = x.days; years = x.years; date = x.date; }
    else { days = daysTo(e.on, today); if (days < 0) continue; const a = parse(e.on); date = utc(a.y, a.m, a.d); }
    if (!hit(days, r)) continue;
    const who = (e.people || []).filter(id => id !== me).map(name).filter(Boolean).join(' & ');   // “Our anniversary” doesn’t need “(You)”
    const yrs = e.yearly && years > 0 ? (e.type === 'anniversary' ? `, ${years} years` : `, ${years} year${years === 1 ? '' : 's'} ago`) : '';
    items.push({ days, text: `${when(days)}: ${e.title}${yrs}${who && !e.title.includes(who) ? ` (${who})` : ''}${days ? `, ${dayTxt(date)}` : ''}`, open: 'dates' });
  }
  for (const d of docDues) {
    if (!d || !valid(d.on)) continue;
    const days = daysTo(d.on, today), r = lead(d.remind, 30);
    if (!hit(days, r)) continue;
    items.push({ days, text: `${days === 0 ? 'Due today' : when(days)}: ${renewTxt(d.what, d.label, d.owner === me ? '' : name(d.owner))}${days ? `, due ${dayTxt(Date.parse(d.on + 'T00:00:00Z'))}` : ''}`, open: 'docs' });
  }
  items.sort((a, b) => a.days - b.days || a.text.localeCompare(b.text));
  return items;
}

// The notification itself. Returns null when there is nothing to say today.
export function message(items) {
  if (!items.length) return null;
  const today = items.filter(x => x.days === 0).length;
  const title = items.length === 1 ? 'Uravu reminder' : today ? `Uravu: ${today} today, ${items.length - today} coming up` : `Uravu: ${items.length} dates coming up`;
  const lines = items.slice(0, 6).map(x => x.text);
  if (items.length > 6) lines.push(`and ${items.length - 6} more`);
  // tapping opens the one thing it is about, or the Dates page when there are several
  const open = items.length === 1 ? items[0].open : items.every(x => x.open === 'docs') ? 'docs' : 'dates';
  return { title: title.replace(', 0 coming up', ''), body: lines.join('\n'), open };
}

// The user's local date and hour now, in their time zone
export function localNow(tz, now = new Date()) {
  let parts;
  try { parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now); }
  catch { parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now); }
  const g = t => parts.find(p => p.type === t).value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, hour: Number(g('hour')) };
}
