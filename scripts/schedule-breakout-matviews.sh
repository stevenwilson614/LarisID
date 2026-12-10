#!/usr/bin/env bash
# Publish listings_deduped (what the site reads) after the day's scrapes.
# 19:15 UTC = 02:15 WIB, in the quiet window. The old 16:15 UTC slot sat on the
# 23:00 WIB traffic hour. The hourly delta catchup does not refresh this view.
# The Cari Produk home file is a separate host cron: scripts/schedule-dir-home-snapshot.sh
# at 21:00 UTC, after this refresh has finished.
# fulfill-scrape-requests (and the item-detail sweep five minutes later) stay
# after this refresh. prune-client-events stays off the rollup.
set -euo pipefail
KEY="${LARISID_SSH_KEY:-$HOME/.ssh/larisid_hetzner}"
HOST="${LARISID_SSH_HOST:-root@84.247.147.205}"
ssh -i "$KEY" -o ConnectTimeout=20 -o BatchMode=yes "$HOST" \
  "docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1" <<'SQL'
select cron.unschedule(jobid) from cron.job
 where jobname in (
   'refresh-breakout-matviews',
   'merge-ext-ingest',
   'merge-ext-detail',
   'refresh-listing-weekly'
 );
select cron.schedule(
  'merge-ext-ingest',
  '0 19 * * *',
  $$SELECT public.merge_ext_ingest(20000)$$
);
select cron.schedule(
  'merge-ext-detail',
  '5 19 * * *',
  $$SELECT public.merge_ext_detail(5000)$$
);
select cron.schedule(
  'refresh-breakout-matviews',
  '15 19 * * *',
  $$SELECT public.refresh_breakout_matviews()$$
);
select cron.schedule(
  'refresh-listing-weekly',
  '15 20 * * *',
  $$select public.refresh_listing_weekly(current_date)$$
);
-- These were timed to run after the matview refresh. The chain moved three
-- hours later, so they move with it. alter_job keeps the live command.
-- prune-client-events is owned by supabase_admin; postgres cannot unschedule it.
select cron.alter_job(jobid, schedule := '30 21 * * *')
  from cron.job where jobname = 'fulfill-scrape-requests';
select cron.alter_job(jobid, schedule := '35 21 * * *')
  from cron.job where jobname = 'fulfill-item-detail-requests';
select cron.alter_job(jobid, schedule := '0 22 * * *')
  from cron.job where jobname = 'scrape-request-notify';
select jobname, schedule, active from cron.job
 where jobname in (
   'merge-ext-ingest',
   'merge-ext-detail',
   'refresh-breakout-matviews',
   'refresh-listing-weekly',
   'fulfill-scrape-requests',
   'fulfill-item-detail-requests',
   'prune-client-events',
  'scrape-request-notify'
 )
 order by jobname;
SQL
ssh -i "$KEY" -o ConnectTimeout=20 -o BatchMode=yes "$HOST" \
  "docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1" <<'SQL'
select cron.alter_job(jobid, schedule := '20 22 * * *')
  from cron.job where jobname = 'prune-client-events';
select jobname, schedule, username from cron.job where jobname = 'prune-client-events';
SQL
echo "OK — ingest 19:00 UTC, detail 19:05, breakout 19:15, listing-weekly 20:15 (02:00 / 02:05 / 02:15 / 03:15 WIB)"
