# Cloud sync with Supabase: setup and deploy

Uravu works with no account at all. These steps switch on **optional** sign-in and sync. Until `config.js` has your project's URL and key, nothing changes.

You do steps 1–7 once, in the Supabase dashboard (https://supabase.com/dashboard). Steps 8–10 happen in this folder. Step 11 (morning reminders) is optional.

## 1. Create the project

1. **New project.** Pick a strong database password and keep it in a password manager. The app never uses it.
2. **Region:** choose **Mumbai (ap-south-1)** if most of your family is in India. It's faster, and the data stays in India.
3. Wait about 2 minutes for the project to start.

> Free projects **pause after 7 days with no activity**. Open the dashboard and click **Restore** to wake one up. The app keeps working offline meanwhile and syncs again once the project is back.

## 2. Create the tables, security rules and vault bucket

Open **SQL Editor › New query**. Paste in each file below, in this order, and click **Run** after each one:

1. `supabase/migrations/20261121000100_uravu_tables.sql`: the 10 tables, row-level security on every table, and the newest-edit-wins trigger
2. `supabase/migrations/20261121000200_uravu_vault_storage.sql`: the private `vault` bucket and its folder-per-user rules
3. `supabase/migrations/20261121000300_uravu_delete_account.sql`: the "Delete my account" function
4. `supabase/migrations/20261121000400_uravu_realtime.sql`: live updates, so a change on one device appears on the others by itself

Each file can be run again safely.

To check: **Table Editor** lists `people, links, events, likes, docs, doc_terms, functions, guests, gifts, settings`, and each one shows **RLS enabled**. **Storage** shows a bucket named `vault` marked **Private**.

(If you use the Supabase CLI instead: `npx supabase link --project-ref <ref>` then `npx supabase db push`.)

## 3. Email sign-in

**Authentication › Sign In / Providers › Email**
- **Enable Email provider:** on
- **Confirm email:** on (recommended; new accounts must click the link in their email)
- **Minimum password length:** 8 (the app asks for at least 8)

## 4. Where sign-in may return to

**Authentication › URL Configuration**
- **Site URL:** your published address, e.g. `https://YOUR-NAME.github.io/uravu/` or `https://uravu-xxxx.vercel.app/`
- **Redirect URLs:** add the same address, plus `http://localhost:8080/` for testing on your computer

Without these, email links and Google sign-in will refuse to come back to the app.

## 5. Make "Email me a sign-in code" work

**Authentication › Emails › Templates › Magic Link**: the default email has only a link. Add the code so people can type it in. This matters for installed apps, because a tapped link opens the browser and not the app:

```html
<h2>Your Uravu sign-in code</h2>
<p>Enter this code in Uravu: <b style="font-size:20px">{{ .Token }}</b></p>
<p>Or tap this link on the same device: <a href="{{ .ConfirmationURL }}">Sign in</a></p>
```

**Email sending limits:** Supabase's built-in email sends only a few emails per hour, which is fine for testing. For real use, set up your own SMTP under **Authentication › Emails › SMTP Settings** (Resend, Brevo, Amazon SES and others all have free tiers).

## 6. Google sign-in (optional)

1. In **Google Cloud Console › APIs & Services › Credentials**, create an **OAuth client ID** of type **Web application**.
   - **Authorized redirect URI:** `https://<your-project-ref>.supabase.co/auth/v1/callback` (Supabase shows this exact value on the Google provider page)
2. In Supabase, go to **Authentication › Sign In / Providers › Google**: switch it on and paste the **Client ID** and **Client secret**.
3. In `config.js`, set `google: true`.

## 7. Copy the two public values

Go to **Project Settings › API** (or **API Keys**) and copy:
- **Project URL** → `supabaseUrl` in `config.js`
- **anon public** key (newer projects call it the **publishable** key) → `supabaseAnonKey` in `config.js`

**Never** copy the `service_role` / **secret** key into the app, into `config.js`, or into git. The anon key is safe to publish: it can only do what the row-level security rules allow, and those only ever let a signed-in person reach their own rows.

## 8. Check the security rules against your real project

1. **Authentication › Users › Add user › Create new user.** Make two test users (for example `uravu-test-a@yourmail.com` and `uravu-test-b@yourmail.com`) and tick **Auto Confirm User**.
2. Create a file named `.env.test` in this folder. It's already in `.gitignore`, so it won't be committed.
   ```
   SUPABASE_URL=https://xxxx.supabase.co
   SUPABASE_ANON_KEY=eyJ...
   URAVU_TEST_EMAIL_A=uravu-test-a@yourmail.com
   URAVU_TEST_PASSWORD_A=...
   URAVU_TEST_EMAIL_B=uravu-test-b@yourmail.com
   URAVU_TEST_PASSWORD_B=...
   ```
3. Run:
   ```
   npm run test:cloud
   ```
   It proves that:
   - signed-out visitors get nothing
   - user B can't read, change, delete or forge user A's rows in any of the 10 tables
   - an older edit never overwrites a newer one
   - documents refuse plain-text numbers
   - B can't list, download, sign a link to, overwrite or delete A's vault files
   - the bucket isn't public

   It cleans up after itself.

## 9. Try it on your computer

```
npm start
```

Open `http://localhost:8080`. With `config.js` filled in, Uravu opens to its sign-in screen. Create an account (or sign in), and your family opens. Open the same address in a second browser or a private window and sign in to the same account: a change in one appears in the other within a second or two.

## 10. Deploy

1. Change `VERSION` at the top of `sw.js`, e.g. `uravu-2026-11-21-2`, so installed phones pick up the new files.
2. Commit `config.js` with your URL and anon key. Don't commit `.env.test`.
3. Push. GitHub Pages or Vercel publishes it, as described in the README.
4. Make sure the published address is in **Site URL / Redirect URLs** (step 4).

## 11. Morning reminders (optional)

With this set up, **Settings › Morning reminders** appears. Each device that switches it on gets one notification on mornings when a birthday (7 days ahead and on the day), remembrance day (3 days ahead), saved date (its own "Remind me") or document renewal (its own reminder time) is coming up. Without these steps the switch stays hidden; **Add to calendar** works either way.

1. **Run the table migration.** In **SQL Editor**, run `supabase/migrations/20261124000100_uravu_reminders.sql`. It adds `push_devices` and `push_prefs`, both with row-level security. Then run `supabase/migrations/20261206000100_uravu_reminders_grants.sql`, which lets the reminder function (`service_role`) read people, dates and these two tables; without it the function fails with "permission denied for table events".
2. **Make a VAPID key pair** (it identifies your server to the push services). On your computer:
   ```
   npx web-push generate-vapid-keys
   ```
   Put the **public** key in `config.js` as `vapidPublicKey`. Keep the **private** key secret: it goes only into Supabase (next step), never into the app or git.
3. **Add the function's secrets.** **Edge Functions › Secrets** (or `npx supabase secrets set NAME=value`):
   - `VAPID_PUBLIC_KEY`: the public key
   - `VAPID_PRIVATE_KEY`: the private key
   - `VAPID_SUBJECT`: `mailto:` plus an email address the push services can contact, e.g. `mailto:you@example.com`
   - `CRON_SECRET`: a long random string, e.g. from `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
4. **Deploy the function** from this folder (needs `npx supabase login` and `npx supabase link --project-ref <ref>` once):
   ```
   npx supabase functions deploy uravu-reminders --no-verify-jwt
   ```
   `--no-verify-jwt` is needed because the scheduled job doesn't sign in. The function checks every caller itself: the job must send `CRON_SECRET`, and "Send a test" must come from a signed-in user, who can only send to their own devices.
5. **Store the address and the secret in Vault**, so the schedule can call the function. In **SQL Editor** (put in your project ref and the same `CRON_SECRET`):
   ```sql
   SELECT vault.create_secret('https://<your-project-ref>.supabase.co/functions/v1/uravu-reminders', 'uravu_reminders_url');
   SELECT vault.create_secret('<the same CRON_SECRET>', 'uravu_cron_secret');
   ```
6. **Turn on the schedule.** Run `supabase/migrations/20261124000200_uravu_reminders_cron.sql`. It switches on `pg_cron` and `pg_net` and calls the function at 2 and 32 minutes past every hour. The last line should show one active job.
7. **Publish** (step 10, with a new `VERSION` in `sw.js`), open the app, and go to **Settings › Morning reminders › On**, then **Send a test now**.

**Good to know**
- **iPhone:** reminders work only in the installed app (Share › Add to Home Screen), on iOS 16.4 or later. The Settings row says so in Safari.
- **Android:** if nothing arrives, check that Chrome's notifications are allowed and that battery saver isn't blocking Chrome.
- The note goes out at the chosen hour in the phone's time zone, once a day, and only on days something is due. To check it ran: **Integrations › Cron › Jobs › uravu-reminders** shows each run, and **Edge Functions › uravu-reminders › Logs** shows any errors.
- To change the time, use the hour buttons in Settings. To stop: **Off** in Settings on each device, or sign out.
- To stop the job for everyone: `SELECT cron.unschedule('uravu-reminders');`

## Old copies from the earlier version

The earlier version kept a copy on each device. The first time the online version opens on such a device, after you sign in it checks that copy against your account. It lists anything only the old copy has and offers **Add to my account**, **Download the old copy as a file**, and **Remove the old copy from this device**. Nothing on the device is removed until you tap Remove twice.

## How it works (for reference)

- **Sign-in required, with a copy on the device.** With `config.js` filled in, the app opens to a sign-in screen the first time. After that it opens straight from the device's copy and catches up with the account in the background. The copy is in IndexedDB `uravu-sync`, one record per row (`copy|user|table|id`) plus `copyInfo`. Document details in it are encrypted with the vault key; photos and PDFs aren't kept. Signing out erases it.
- The device also remembers the sign-in (Supabase's session, `uravu.auth`) and, once entered, the vault key (in IndexedDB `uravu-sync`, as a key the browser won't let anyone read out).
- **Offline:** the app opens and works from the copy. Changes are written to it at once and sent when the internet is back; an orange strip says so. Opening document files, adding files, changing the vault PIN, restoring a backup and clearing everything still need internet. If the browser won't store the copy (storage blocked or full), changes made offline are undone with a message. The very first sign-in on a device needs internet.
- **Saving:** each change goes into the copy straight away. About half a second later the app compares the data with what the account has and sends the difference. It also checks on opening, when the internet comes back, when the app comes back to the screen, and every 2 minutes.
- **Live updates:** each signed-in device listens to Supabase Realtime for changes to its own user's rows (RLS applies). When another device saves something, this device pulls it in within a second or two.
- Each row has `owner_id, id, data, updated_at, deleted, server_at`. The newest `updated_at` wins, and the database itself refuses an older edit (the `uravu_touch` trigger). Deleting something sets `deleted = true` and blanks its details.
- **Vault:** document numbers, notes, names, file names, and every photo and PDF are encrypted on the device with AES-256-GCM before they're saved. The key comes from the vault PIN (PBKDF2-SHA256, 600,000 rounds, random salt). Files are fetched with one-minute signed links and opened in memory only. A forgotten PIN can't be recovered.
- **Changing the vault PIN** (Account › Document vault): the vault key stays the same and is locked again with a key made from the new PIN (new salt). The locked key is kept in the `settings` row `vault` as `wrap`. Documents and files aren't re-encrypted, so the change is one row update. Other signed-in devices stay unlocked. Because the vault key doesn't change, someone who already had the old PIN *and* a copy of the old vault row could still open the data; to rule that out you'd have to delete and re-add the documents.
- **Reminders:** `push_devices` holds each device's push address and keys, and `push_prefs` holds the hour, time zone and document due dates (copied by a device with the vault open, since the documents themselves are encrypted). The `uravu-reminders` function reads people, events and these rows with the service role, and sends one Web Push note per user per day (`last_sent` stops a second one). The rules for what goes in a note are in `digest.mjs`, which follows the app's own Dates rules.
- Without `config.js` values (as in the automatic tests), the app works the old way, on the device only.
