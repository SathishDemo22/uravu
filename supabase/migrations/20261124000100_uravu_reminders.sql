/* TASK - Uravu morning reminders: which devices get a notification, at what hour, and the document due dates */

-- 1) Devices: one row per phone/browser that switched reminders on. The endpoint and keys come from the browser's push service.

CREATE TABLE IF NOT EXISTS public.push_devices
(
	 owner_id		UUID			NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE
	,endpoint		TEXT			NOT NULL
	,p256dh			TEXT			NOT NULL
	,auth			TEXT			NOT NULL
	,ua				TEXT			NOT NULL DEFAULT ''
	,created_at		TIMESTAMPTZ		NOT NULL DEFAULT now()
	,PRIMARY KEY (owner_id, endpoint)
	,CHECK (endpoint LIKE 'https://%')
	,CHECK (octet_length(endpoint) + octet_length(p256dh) + octet_length(auth) + octet_length(ua) < 4000)
)
;

-- 2) Prefs: one row per user. hour = local hour for the morning summary, tz = IANA time zone (e.g. Asia/Kolkata).
--    doc_dues: the due dates of documents, written by a phone with the vault open, because the documents themselves
--    are encrypted. Only [{ on, remind, what, label, owner }]: a date, a lead time, the document type and whose it is.
--    last_sent: the local date the server last checked this user, so one summary goes out per day.

CREATE TABLE IF NOT EXISTS public.push_prefs
(
	 owner_id		UUID			NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE
	,hour			SMALLINT		NOT NULL DEFAULT 8
	,tz				TEXT			NOT NULL DEFAULT 'Asia/Kolkata'
	,doc_dues		JSONB			NOT NULL DEFAULT '[]'::JSONB
	,last_sent		DATE
	,updated_at		TIMESTAMPTZ		NOT NULL DEFAULT now()
	,PRIMARY KEY (owner_id)
	,CHECK (hour BETWEEN 5 AND 21)
	,CHECK (octet_length(tz) < 64)
	,CHECK (jsonb_typeof(doc_dues) = 'array')
	,CHECK (octet_length(doc_dues::TEXT) < 50000)
)
;

-- 3) Row Level Security: own rows only. The reminder function reads every row with the service role, which bypasses RLS.

DO $$
DECLARE
	t TEXT;
BEGIN
	FOREACH t IN ARRAY ARRAY['push_devices', 'push_prefs']
	LOOP
		EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
		EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
		EXECUTE format('DROP POLICY IF EXISTS own_select ON public.%I', t);
		EXECUTE format('DROP POLICY IF EXISTS own_insert ON public.%I', t);
		EXECUTE format('DROP POLICY IF EXISTS own_update ON public.%I', t);
		EXECUTE format('DROP POLICY IF EXISTS own_delete ON public.%I', t);
		EXECUTE format('CREATE POLICY own_select ON public.%I FOR SELECT TO authenticated USING ((SELECT auth.uid()) = owner_id)', t);
		EXECUTE format('CREATE POLICY own_insert ON public.%I FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = owner_id)', t);
		EXECUTE format('CREATE POLICY own_update ON public.%I FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = owner_id) WITH CHECK ((SELECT auth.uid()) = owner_id)', t);
		EXECUTE format('CREATE POLICY own_delete ON public.%I FOR DELETE TO authenticated USING ((SELECT auth.uid()) = owner_id)', t);
		EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
		EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
	END LOOP;
END
$$;
