#!/usr/bin/env bash
# Stage 2 of the Verifikasi toko pre-live test: database logic, nothing persisted.
#
# Runs, on the live Contabo Postgres, inside ONE transaction that ends in
# ROLLBACK:
#   1. a snapshot of the public schema
#   2. the migration body        (supabase/migrations/20261231120000_shop_verification.sql)
#   3. the cases                 (scripts/sql/shop-verify-stage2-cases.sql)
#   4. the rollback file body    (supabase/rollbacks/20261231120000_shop_verification_rollback.sql)
#   5. a second snapshot, compared with the first (case 2.11)
# then ROLLBACK, and a fresh query proves nothing was left behind.
#
# The migration and rollback files each carry their own `begin; … commit;`.
# Those two lines are stripped here so the outer transaction stays open. The
# script refuses to run if any other commit / rollback statement is found.
#
# lock_timeout is 3 seconds: if the brief lock on ext_shop_scrape_jobs or
# auth.users cannot be had, the run fails and rolls back instead of stalling
# the live queue or sign-in.
#
#   bash scripts/test-shop-verify-stage2.sh            # run
#   bash scripts/test-shop-verify-stage2.sh --print    # print the SQL, run nothing
#
# This is a test, not a deploy. To apply the migration for real (stage 3,
# needs approval):  bash scripts/apply-selfhost.sh supabase/migrations/20261231120000_shop_verification.sql
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MIGRATION="$ROOT/supabase/migrations/20261231120000_shop_verification.sql"
ROLLBACK="$ROOT/supabase/rollbacks/20261231120000_shop_verification_rollback.sql"
CASES="$ROOT/scripts/sql/shop-verify-stage2-cases.sql"
KEY="${LARISID_SSH_KEY:-$HOME/.ssh/larisid_hetzner}"
HOST="${LARISID_SSH_HOST:-root@84.247.147.205}"

for f in "$MIGRATION" "$ROLLBACK" "$CASES"; do
  [[ -f "$f" ]] || { echo "Missing $f" >&2; exit 1; }
done

# Body of a migration file without its own transaction wrapper.
strip_tx() {
  local file="$1" n_begin n_commit body
  n_begin="$(grep -ciE '^[[:space:]]*begin[[:space:]]*;[[:space:]]*$' "$file" || true)"
  n_commit="$(grep -ciE '^[[:space:]]*commit[[:space:]]*;[[:space:]]*$' "$file" || true)"
  if [[ "$n_begin" != "1" || "$n_commit" != "1" ]]; then
    echo "Expected exactly one 'begin;' and one 'commit;' line in $file (found $n_begin / $n_commit)." >&2
    exit 1
  fi
  body="$(awk 'tolower($0) !~ /^[ \t]*(begin|commit)[ \t]*;[ \t]*$/' "$file")"
  # Anything left that could end the outer transaction is a hard stop.
  if printf '%s\n' "$body" | grep -niE '(^|;)[[:space:]]*(commit|rollback|abort|end[[:space:]]+transaction|start[[:space:]]+transaction)([[:space:]]|;|$)' >&2; then
    echo "Refusing to run: $file still has a transaction statement after stripping." >&2
    exit 1
  fi
  printf '%s\n' "$body"
}

if grep -niE '(^|;)[[:space:]]*(commit|rollback|abort|begin)[[:space:]]*;' "$CASES" >&2; then
  echo "Refusing to run: $CASES must not contain transaction statements." >&2
  exit 1
fi

SNAPSHOT_VIEW="$(cat <<'SQL'
create temp view _sv_snap as
  select 'function'::text as kind,
         p.oid::regprocedure::text as ident,
         md5(pg_get_functiondef(p.oid))
           || ' acl=' || coalesce(p.proacl::text, '')
           || ' comment=' || coalesce(obj_description(p.oid, 'pg_proc'), '') as def
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
  union all
  select 'column', c.table_name || '.' || c.column_name,
         c.data_type || ' null=' || c.is_nullable || ' default=' || coalesce(c.column_default, '')
    from information_schema.columns c
   where c.table_schema = 'public'
  union all
  select 'index', i.indexname, i.indexdef
    from pg_indexes i
   where i.schemaname = 'public'
  union all
  select 'constraint', k.conrelid::regclass::text || '.' || k.conname, pg_get_constraintdef(k.oid)
    from pg_constraint k
   where k.connamespace = 'public'::regnamespace and k.conrelid <> 0
  union all
  select 'policy', po.tablename || '.' || po.policyname,
         coalesce(po.cmd, '') || ' roles=' || coalesce(po.roles::text, '')
           || ' using=' || coalesce(po.qual, '') || ' check=' || coalesce(po.with_check, '')
    from pg_policies po
   where po.schemaname = 'public'
  union all
  select 'relation', r.oid::regclass::text,
         r.relkind::text || ' acl=' || coalesce(r.relacl::text, '') || ' rls=' || r.relrowsecurity::text
           || ' comment=' || coalesce(obj_description(r.oid, 'pg_class'), '')
    from pg_class r
   where r.relnamespace = 'public'::regnamespace and r.relkind in ('r', 'v', 'm', 'S')
  union all
  select 'fk_into_auth', k.conrelid::regclass::text || '.' || k.conname, pg_get_constraintdef(k.oid)
    from pg_constraint k
   where k.contype = 'f' and k.confrelid = 'auth.users'::regclass;
SQL
)"

build_sql() {
  cat <<'SQL'
\set ON_ERROR_STOP on
\pset pager off
\pset format unaligned
\pset fieldsep ' | '
\pset tuples_only on
select md5(pg_get_functiondef('public.claim_shop_scrape_jobs(text,int)'::regprocedure)) as claim_md5_before \gset
select count(*) as jobs_before from public.ext_shop_scrape_jobs \gset

begin;
set local lock_timeout to '3s';
set local statement_timeout to '60s';
select 'SV_STAGE2_BEGIN ' || clock_timestamp()::text;
create temp table _sv_clock on commit drop as select clock_timestamp() as t0;
SQL
  printf '%s\n' "$SNAPSHOT_VIEW"
  echo "create temp table _sv_before on commit drop as select * from _sv_snap;"
  echo "-- ═══ migration ═══"
  strip_tx "$MIGRATION"
  echo "select 'SV_STAGE2_MIGRATED table=' || coalesce(to_regclass('public.user_shop_verifications')::text, 'MISSING');"
  echo "-- ═══ cases ═══"
  cat "$CASES"
  echo "-- ═══ rollback file ═══"
  strip_tx "$ROLLBACK"
  cat <<'SQL'
-- ═══ 2.11 schema identical to before ═══
create temp table _sv_after on commit drop as select * from _sv_snap;
select pg_temp.sv_ok(
  '2.11',
  'rollback file leaves the schema identical to before',
  (select count(*) from (
     (select * from _sv_before except select * from _sv_after)
     union all
     (select * from _sv_after except select * from _sv_before)
   ) d) = 0,
  coalesce((
    select string_agg(kind || ' ' || ident, '; ')
      from (
        (select * from _sv_before except select * from _sv_after)
        union all
        (select * from _sv_after except select * from _sv_before)
      ) d
  ), format('%s objects compared', (select count(*) from _sv_before)))
);
select pg_temp.sv_ok(
  '2.11',
  'rollback file removed the table, the columns and every new function',
  to_regclass('public.user_shop_verifications') is null
    and not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'ext_shop_scrape_jobs'
                       and column_name in ('kind', 'user_id'))
    and not exists (select 1 from pg_proc
                     where pronamespace = 'public'::regnamespace
                       and (proname like 'shop\_verify%' or proname like '\_shop\_verify%'
                            or proname in ('claim_shop_verify_jobs', 'complete_shop_verify', '_shop_url_key'))),
  ''
);

select 'SV_CASE | ' || case_id || ' | ' || case when pass then 'PASS' else 'FAIL' end
       || ' | ' || name || case when detail <> '' and not pass then ' | ' || detail else '' end
  from _sv_results
 order by seq;
select 'SV_STAGE2_SUMMARY pass=' || count(*) filter (where pass)
       || ' fail=' || count(*) filter (where not pass)
       || ' held_ms=' || round(extract(epoch from (clock_timestamp() - (select t0 from _sv_clock))) * 1000)
  from _sv_results;
rollback;

-- ═══ after ROLLBACK: nothing persisted ═══
select 'SV_STAGE2_PERSISTED'
       || ' table=' || coalesce(to_regclass('public.user_shop_verifications')::text, 'none')
       || ' columns=' || (select count(*) from information_schema.columns
                           where table_schema = 'public' and table_name = 'ext_shop_scrape_jobs'
                             and column_name in ('kind', 'user_id'))
       || ' functions=' || (select count(*) from pg_proc
                             where pronamespace = 'public'::regnamespace
                               and (proname like 'shop\_verify%' or proname like '\_shop\_verify%'
                                    or proname in ('claim_shop_verify_jobs', 'complete_shop_verify', '_shop_url_key')))
       || ' test_jobs=' || (select count(*) from public.ext_shop_scrape_jobs
                             where claimed_by = 'sv-test-host' or source_url like '%/shop/99000000000_')
       || ' test_profiles=' || (select count(*) from public.user_store_profiles
                                 where shopee_shop_id in (990000000001, 990000000002))
       || ' claim_fn_unchanged=' || (md5(pg_get_functiondef('public.claim_shop_scrape_jobs(text,int)'::regprocedure)) = :'claim_md5_before')::text
       || ' jobs_before=' || :'jobs_before'
       || ' jobs_after=' || (select count(*) from public.ext_shop_scrape_jobs);
SQL
}

if [[ "${1:-}" == "--print" ]]; then
  build_sql
  exit 0
fi

SQL_TEXT="$(build_sql)"
echo "Stage 2: migration + cases + rollback file inside one rolled-back transaction → $HOST supabase-db"
OUT="$(printf '%s\n' "$SQL_TEXT" | ssh -i "$KEY" -o ConnectTimeout=20 -o BatchMode=yes "$HOST" \
  "docker exec -i supabase-db psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1" 2>&1)" || {
  echo "$OUT"
  echo
  echo "FAILED: psql stopped on an error. The transaction was not committed (the connection closed inside it)." >&2
  exit 1
}

printf '%s\n' "$OUT" | grep -E '^SV_' || true
SUMMARY="$(printf '%s\n' "$OUT" | grep -E '^SV_STAGE2_SUMMARY' || true)"
PERSISTED="$(printf '%s\n' "$OUT" | grep -E '^SV_STAGE2_PERSISTED' || true)"
if [[ -z "$SUMMARY" || -z "$PERSISTED" ]]; then
  echo "$OUT"
  echo "FAILED: the run did not reach the summary." >&2
  exit 1
fi
if [[ "$SUMMARY" != *" fail=0 "* ]]; then
  echo "FAILED: at least one case failed." >&2
  exit 1
fi
if [[ "$PERSISTED" != *"table=none columns=0 functions=0 test_jobs=0 test_profiles=0 claim_fn_unchanged=true"* ]]; then
  echo "FAILED: something persisted after ROLLBACK. Look at the SV_STAGE2_PERSISTED line." >&2
  exit 1
fi
echo "OK: every case passed and nothing persisted."
