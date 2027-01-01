-- Rollback for supabase/migrations/20261231120000_shop_verification.sql.
--
-- Puts the schema back exactly as it was before Verifikasi toko: drops the new
-- table and functions, removes kind / user_id from ext_shop_scrape_jobs, and
-- restores claim_shop_scrape_jobs to its 20260918120000 body.
--
-- Run it only after the site no longer calls shop_verify_* (revert the UI
-- first). It deletes every verification row and every verify job. Verify jobs
-- must go before the column does: without `kind` the restored claim function
-- would hand them to the worker as My Toko catalog scrapes.
--
--   bash scripts/apply-selfhost.sh supabase/rollbacks/20261231120000_shop_verification_rollback.sql
--
-- Proven by case 2.11 in scripts/test-shop-verify-stage2.sh (schema snapshot
-- before the migration equals the snapshot after this file).

begin;
set local lock_timeout to '3s';
set local statement_timeout to '60s';

drop function if exists public.complete_shop_verify(uuid, text, boolean, text, text, text, text);
drop function if exists public.claim_shop_verify_jobs(text, int);
drop function if exists public.shop_verify_public(uuid);
drop function if exists public.shop_verify_status();
drop function if exists public.shop_verify_check();
drop function if exists public.shop_verify_start();
drop function if exists public._shop_verify_state(uuid);
drop function if exists public._shop_url_key(text);
drop function if exists public._shop_verify_new_code();
drop function if exists public._shop_verify_norm(text);

-- Restore the claim function first, so there is no moment where it still
-- filters on a column that is about to go.
create or replace function public.claim_shop_scrape_jobs(
  p_host  text,
  p_limit int default 1
) returns jsonb
language plpgsql
security definer
set search_path = public
set statement_timeout = '10s'
as $$
declare
  v_host text := left(nullif(btrim(coalesce(p_host, '')), ''), 80);
  v_lim  int := greatest(1, least(coalesce(p_limit, 1), 5));
  v_out  jsonb;
begin
  if v_host is null then
    return '[]'::jsonb;
  end if;

  update public.ext_shop_scrape_jobs
     set status = 'pending',
         claimed_by = null,
         claimed_at = null
   where status = 'claimed'
     and claimed_at < now() - interval '8 minutes';

  with next as (
    select j.id
      from public.ext_shop_scrape_jobs j
     where j.status = 'pending'
     order by j.created_at
     limit v_lim
     for update skip locked
  ),
  claimed as (
    update public.ext_shop_scrape_jobs j
       set status = 'claimed',
           claimed_by = v_host,
           claimed_at = now()
      from next n
     where j.id = n.id
     returning j.id, j.source_url, j.shop_id, j.store_name, j.client_id, j.created_at
  )
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', c.id,
             'source_url', c.source_url,
             'shop_id', c.shop_id,
             'store_name', c.store_name,
             'client_id', c.client_id,
             'created_at', c.created_at
           )
         ), '[]'::jsonb)
    into v_out
    from claimed c;

  return coalesce(v_out, '[]'::jsonb);
end $$;

comment on function public.claim_shop_scrape_jobs(text, int) is
  'Mac poller: lease pending shop-scrape jobs. service_role only.';

revoke all on function public.claim_shop_scrape_jobs(text, int) from public, anon, authenticated;
grant execute on function public.claim_shop_scrape_jobs(text, int) to service_role;

do $$
begin
  if exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'ext_shop_scrape_jobs'
       and column_name = 'kind'
  ) then
    execute $q$delete from public.ext_shop_scrape_jobs where kind = 'verify'$q$;
  end if;
end $$;

drop index if exists public.ext_shop_scrape_jobs_verify_open_uidx;
drop index if exists public.ext_shop_scrape_jobs_verify_user_idx;

alter table public.ext_shop_scrape_jobs
  drop column if exists kind,
  drop column if exists user_id;

drop table if exists public.user_shop_verifications;

notify pgrst, 'reload schema';
commit;
