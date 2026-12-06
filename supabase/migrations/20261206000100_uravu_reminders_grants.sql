/* TASK - Uravu morning reminders: let the uravu-reminders Edge Function (service_role) read what it needs.
   The tables were granted to "authenticated" only; newer Supabase projects don't grant service_role on new tables,
   so the function failed with "permission denied for table events" (42501). service_role already bypasses RLS;
   it only lacked the table privileges. Safe to run again. */

-- 1) Read only: people (birthdays, remembrance days), events (saved dates), settings (who "me" is)

GRANT SELECT ON public.people TO service_role;
GRANT SELECT ON public.events TO service_role;
GRANT SELECT ON public.settings TO service_role;

-- 2) Reminder tables: read devices and prefs, remove devices the push service says are gone, stamp last_sent

GRANT SELECT, DELETE ON public.push_devices TO service_role;
GRANT SELECT, UPDATE ON public.push_prefs TO service_role;

-- Check: 5 tables, service_role privileges
SELECT
	 G.table_name						AS "Table"
	,string_agg(G.privilege_type, ', ' ORDER BY G.privilege_type)	AS "Privileges"
FROM
	information_schema.role_table_grants AS G
WHERE
	G.grantee = 'service_role'
	AND G.table_schema = 'public'
	AND G.table_name IN ('people', 'events', 'settings', 'push_devices', 'push_prefs')
GROUP BY
	G.table_name
ORDER BY
	G.table_name
;
