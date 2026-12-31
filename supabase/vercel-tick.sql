-- Only for hosting the backend on Vercel, where nothing runs between requests.
-- Every 30 seconds, while a call is waiting or unfinished, the database calls the site
-- so that queued calls are dialled and unanswered ones are closed. Idle otherwise.
-- Remove with: select cron.unschedule('calling-tick');
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('calling-tick', '30 seconds', $job$
  select net.http_get(url := 'https://vignan-tele.vercel.app/api/tick', timeout_milliseconds := 25000)
  where exists (select 1 from public.admission_calls where status in ('queued','dialing','in_progress'))
     or exists (select 1 from public.calling_calls where ended_at is null);
$job$);
