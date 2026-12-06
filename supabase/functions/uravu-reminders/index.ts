// Uravu – morning reminders (Supabase Edge Function, Deno).
//
// Two ways in:
//  1. The hourly cron job (header x-cron-secret = CRON_SECRET): for every user whose local time has reached their
//     reminder hour and who hasn't been checked today, work out today's reminders and send one notification to each
//     of their devices.
//  2. "Send a test" in the app (the signed-in user's own token): sends that user's summary for today right now,
//     or a short "reminders are on" note when nothing is due.
//
// Secrets (Edge Functions › Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:you@example.com),
// CRON_SECRET. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
// Deploy with:  npx supabase functions deploy uravu-reminders --no-verify-jwt   (it checks callers itself, below)

import { createClient } from 'npm:@supabase/supabase-js@2.109.0';
import webpush from 'npm:web-push@3.6.7';
import { digest, message, localNow } from './digest.mjs';

const env = (k: string) => Deno.env.get(k) || '';
const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
webpush.setVapidDetails(env('VAPID_SUBJECT') || 'mailto:admin@example.com', env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'));

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// constant-time compare, so the secret can't be guessed one letter at a time
function same(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

async function rows(table: string, owner: string, cols = 'id, data') {
  const out: { id: string; data: Record<string, unknown> }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).eq('owner_id', owner).eq('deleted', false).order('id').range(from, from + 999);
    if (error) throw error;
    out.push(...(data as typeof out));
    if (data.length < 1000) return out;
  }
}

async function itemsFor(owner: string, today: string, docDues: unknown[]) {
  const [people, events, main] = await Promise.all([rows('people', owner), rows('events', owner), db.from('settings').select('data').eq('owner_id', owner).eq('id', 'main').maybeSingle()]);
  const me = (main.data?.data as { me?: string } | undefined)?.me || 'me';
  return digest({ people: Object.fromEntries(people.map(r => [r.id, r.data])), events: events.map(r => r.data), docDues: Array.isArray(docDues) ? docDues : [], me, today });
}

// Sends to every device of this user. Devices the push service says are gone (404/410) are removed.
async function sendAll(owner: string, msg: { title: string; body: string; open: string }) {
  const { data: devices, error } = await db.from('push_devices').select('endpoint, p256dh, auth').eq('owner_id', owner);
  if (error) throw error;
  let sent = 0;
  for (const d of devices || []) {
    try {
      await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify(msg), { TTL: 12 * 3600, urgency: 'normal' });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from('push_devices').delete().eq('owner_id', owner).eq('endpoint', d.endpoint);
      else console.error('push failed', code, String((e as Error).message || e).slice(0, 200));
    }
  }
  return { devices: (devices || []).length, sent };
}

async function runCron() {
  const { data: prefs, error } = await db.from('push_prefs').select('owner_id, hour, tz, doc_dues, last_sent');
  if (error) throw error;
  let users = 0, notified = 0;
  for (const p of prefs || []) {
    const now = localNow(p.tz);
    // not yet their hour, already done today, or too late in the evening to start pinging
    if (now.hour < p.hour || now.hour > 21 || p.last_sent === now.date) continue;
    users++;
    try {
      const msg = message(await itemsFor(p.owner_id, now.date, p.doc_dues));
      if (msg) { const r = await sendAll(p.owner_id, msg); if (r.sent) notified++; }
      await db.from('push_prefs').update({ last_sent: now.date }).eq('owner_id', p.owner_id);
    } catch (e) { console.error('user failed', p.owner_id, String((e as Error).message || e).slice(0, 200)); }
  }
  return { checked: users, notified };
}

async function runTest(token: string) {
  const { data: u, error } = await db.auth.getUser(token);
  if (error || !u?.user) return reply({ error: 'not signed in' }, 401);
  const owner = u.user.id;
  const { data: p } = await db.from('push_prefs').select('tz, doc_dues').eq('owner_id', owner).maybeSingle();
  const now = localNow(p?.tz || 'Asia/Kolkata');
  const msg = message(await itemsFor(owner, now.date, p?.doc_dues || [])) || { title: 'Uravu reminders are on', body: 'Nothing due today. You’ll get a note on the mornings something is coming up.', open: 'dates' };
  const r = await sendAll(owner, msg);
  return reply(r);
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405);
  try {
    if (same(req.headers.get('x-cron-secret') || '', env('CRON_SECRET'))) return reply(await runCron());
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (token) return await runTest(token);
    return reply({ error: 'not allowed' }, 401);
  } catch (e) {
    console.error(e);
    return reply({ error: 'failed' }, 500);
  }
});
