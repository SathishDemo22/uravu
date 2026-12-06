/* TASK - Uravu morning reminders: call the uravu-reminders Edge Function every 30 minutes.
   Run this AFTER the two Vault secrets exist (SUPABASE.md, step 11): uravu_reminders_url and uravu_cron_secret.
   Every 30 minutes, not hourly, so places half an hour off UTC (India) still get the note at the hour they chose. */

-- 1) Extensions: pg_cron runs the schedule, pg_net makes the web call

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- 2) Replace any earlier copy of the job, then schedule it

SELECT
	cron.unschedule(J.jobid)
FROM
	cron.job AS J
WHERE
	J.jobname = 'uravu-reminders'
;

SELECT
	cron.schedule
	(
		 'uravu-reminders'
		,'2,32 * * * *'
		,$job$
		SELECT
			net.http_post
			(
				 url := (SELECT S.decrypted_secret FROM vault.decrypted_secrets AS S WHERE S.name = 'uravu_reminders_url')
				,headers := jsonb_build_object
				(
					 'Content-Type', 'application/json'
					,'x-cron-secret', (SELECT S.decrypted_secret FROM vault.decrypted_secrets AS S WHERE S.name = 'uravu_cron_secret')
				)
				,body := '{}'::JSONB
				,timeout_milliseconds := 60000
			)
		;
		$job$
	)
;

-- Check: one row, active
SELECT J.jobname, J.schedule, J.active FROM cron.job AS J WHERE J.jobname = 'uravu-reminders';
