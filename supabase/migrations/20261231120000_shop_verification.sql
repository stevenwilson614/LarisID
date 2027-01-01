-- Verifikasi toko: prove a LarisID user controls a Shopee shop, without the
-- Shopee Open Platform API.
--
-- WHY. Today nothing is proven: anyone can paste any shop URL into My Toko.
-- LarisID is not a registered business yet, so the official shop authorization
-- (the BigSeller flow) is not open to us. This is the same idea as proving you
-- own a domain with a DNS record: we show a short code, the seller adds it to
-- their shop description inside Shopee, and the Mac shop worker reads the
-- public storefront. Only someone with seller access can edit that field.
-- No password, OTP or cookie ever reaches LarisID.
--
-- RULES THIS FILE ENFORCES
--   * Verified state is NOT on user_store_profiles. That table's RLS lets a
--     user write their own row, so a verified_at column there could be set from
--     the browser. user_shop_verifications has no client write access at all.
--   * The match is done here, in SQL, against the code stored here. The code
--     never comes from the client and the worker only sends description text.
--   * Nothing is gated on verification. My Toko works the same without it.
--   * claim_shop_scrape_jobs changes in exactly one way: it skips
--     kind = 'verify'. Verify jobs are leased by their own RPC, so a worker
--     that does not know about them can never pick one up.
--
-- ROLLBACK. supabase/rollbacks/20261231120000_shop_verification_rollback.sql
-- TESTS.    bash scripts/test-shop-verify-stage2.sh (runs this file, the
--           cases, and the rollback inside one transaction that is rolled back)
-- DOCS.     docs/mytoko-bench.md, docs/alat-shop-scrape.md

begin;
-- The ALTER below needs a brief exclusive lock on ext_shop_scrape_jobs and the
-- foreign key a brief lock on auth.users. Give up after 3 seconds rather than
-- queue behind a long transaction and stall the live shop queue or sign-in.
set local lock_timeout to '3s';
set local statement_timeout to '60s';

-- ── table ───────────────────────────────────────────────────────────────────
create table if not exists public.user_shop_verifications (
  id              uuid        primary key default gen_random_uuid(),
  user_id         uuid        not null references auth.users(id) on delete cascade,
  shop_id         bigint      not null check (shop_id > 0),
  code            text        not null,
  code_expires_at timestamptz not null,
  verified_at     timestamptz,
  method          text,
  shop_username   text,
  store_name      text,
  last_checked_at timestamptz,
  last_result     text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint user_shop_verifications_user_shop_key unique (user_id, shop_id),
  constraint user_shop_verifications_code_key unique (code)
);

comment on table public.user_shop_verifications is
  'Proof that a user controls a Shopee shop (code seen in the public shop '
  'description). Keyed by (user_id, shop_id). Written only by SECURITY DEFINER '
  'functions; the browser can read its own rows and nothing else.';
comment on column public.user_shop_verifications.last_result is
  'verified | code_not_found | blocked | read_failed | shop_mismatch';
comment on column public.user_shop_verifications.shop_username is
  'Shop username as the worker saw it on Shopee. Used to match a public '
  'profile link. Never taken from the client.';

alter table public.user_shop_verifications enable row level security;

drop policy if exists "Users read their own shop verifications"
  on public.user_shop_verifications;
create policy "Users read their own shop verifications"
  on public.user_shop_verifications
  for select
  to authenticated
  using (auth.uid() = user_id);

-- Default privileges in this database hand new tables to anon and
-- authenticated. Take all of it back, then allow read only.
revoke all on table public.user_shop_verifications from public, anon, authenticated;
grant select on table public.user_shop_verifications to authenticated;
grant all on table public.user_shop_verifications to service_role;

-- ── job queue: verify jobs ride the existing shop queue ─────────────────────
alter table public.ext_shop_scrape_jobs
  add column if not exists kind text not null default 'catalog'
    check (kind in ('catalog', 'verify')),
  add column if not exists user_id uuid;

comment on column public.ext_shop_scrape_jobs.kind is
  'catalog = My Toko paste (claim_shop_scrape_jobs). verify = Verifikasi toko '
  '(claim_shop_verify_jobs). The two are never leased by the same RPC.';
comment on column public.ext_shop_scrape_jobs.user_id is
  'Signed-in owner of a verify job. Null for catalog jobs (those use client_id).';

-- One open verify job per user and shop.
create unique index if not exists ext_shop_scrape_jobs_verify_open_uidx
  on public.ext_shop_scrape_jobs (user_id, shop_id)
  where kind = 'verify' and status in ('pending', 'claimed');

create index if not exists ext_shop_scrape_jobs_verify_user_idx
  on public.ext_shop_scrape_jobs (user_id, created_at desc)
  where kind = 'verify';

-- ── claim (Mac): the one change is `and j.kind <> 'verify'` ─────────────────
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
       and j.kind <> 'verify'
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
  'Mac poller: lease pending shop-scrape jobs. service_role only. '
  'Skips kind = verify (those go through claim_shop_verify_jobs).';

revoke all on function public.claim_shop_scrape_jobs(text, int) from public, anon, authenticated;
grant execute on function public.claim_shop_scrape_jobs(text, int) to service_role;

-- ── helpers (not callable from the API) ─────────────────────────────────────
-- Fold a text for matching: dash look-alikes become '-', every kind of
-- whitespace and zero-width character is removed, then upper case. A phone
-- keyboard that turns '-' into an en dash or adds a space must not fail a
-- seller who did the right thing.
create or replace function public._shop_verify_norm(p_text text)
returns text
language sql
immutable
set search_path = public
as $$
  select upper(
    regexp_replace(
      translate(coalesce(p_text, ''), U&'\2010\2011\2012\2013\2014\2212', '------'),
      U&'[\0009\000A\000B\000C\000D\0020\00A0\1680\2000-\200D\2028\2029\202F\205F\3000\FEFF]+',
      '',
      'g'
    )
  );
$$;

-- LARIS- plus six characters. No vowels (so it cannot spell a word) and no
-- look-alikes (0/O, 1/I/L). The code is not a secret: what proves control is
-- that it appears in a field only the seller can edit.
create or replace function public._shop_verify_new_code()
returns text
language sql
volatile
set search_path = public
as $$
  select 'LARIS-' || string_agg(
           substr('BCDFGHJKMNPQRSTVWXYZ23456789', 1 + floor(random() * 28)::int, 1), ''
         )
    from generate_series(1, 6);
$$;

-- 'id:123' for shopee.co.id/shop/123, 'u:name' for shopee.co.id/name, else null.
create or replace function public._shop_url_key(p_url text)
returns text
language sql
immutable
set search_path = public
as $$
  with p as (
    select regexp_replace(
             regexp_replace(lower(btrim(coalesce(p_url, ''))), '[?#].*$', ''),
             '^(https?:)?/*(www\.)?shopee\.co\.id/+', '>'
           ) as path
  )
  select case
           when path !~ '^>' then null
           when path ~ '^>shop/[0-9]+(/.*)?$' then 'id:' || substring(path from '^>shop/([0-9]+)')
           when path ~ '^>[a-z0-9._-]+/?$' then 'u:' || rtrim(substr(path, 2), '/')
           else null
         end
    from p;
$$;

-- One payload shape for start / check / status, so the SPA reads one thing.
create or replace function public._shop_verify_state(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_shop  bigint;
  v_name  text;
  v       public.user_shop_verifications%rowtype;
  v_job   public.ext_shop_scrape_jobs%rowtype;
  v_used  int;
  v_has_v boolean;
  v_has_j boolean;
begin
  if p_user is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;

  select p.shopee_shop_id, p.shopee_store_name
    into v_shop, v_name
    from public.user_store_profiles p
   where p.user_id = p_user;
  if v_shop is null or v_shop <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_shop');
  end if;

  select * into v
    from public.user_shop_verifications x
   where x.user_id = p_user and x.shop_id = v_shop;
  v_has_v := found;

  select * into v_job
    from public.ext_shop_scrape_jobs j
   where j.kind = 'verify'
     and j.user_id = p_user
     and j.shop_id = v_shop
     and j.status in ('pending', 'claimed')
   order by j.created_at desc
   limit 1;
  v_has_j := found;

  select count(*)::int into v_used
    from public.ext_shop_scrape_jobs j
   where j.kind = 'verify'
     and j.user_id = p_user
     and j.created_at > now() - interval '1 day';

  return jsonb_build_object(
    'ok', true,
    'shop_id', v_shop,
    'store_name', v_name,
    'verified', v_has_v and v.verified_at is not null,
    'verified_at', case when v_has_v then v.verified_at end,
    -- The code is only handed out while it can still be used.
    'code', case
              when v_has_v and v.verified_at is null and v.code_expires_at > now()
              then v.code
            end,
    'code_expires_at', case
                         when v_has_v and v.verified_at is null then v.code_expires_at
                       end,
    'last_result', case when v_has_v then v.last_result end,
    'last_checked_at', case when v_has_v then v.last_checked_at end,
    'job', case
             when v_has_j then jsonb_build_object(
               'id', v_job.id,
               'status', v_job.status,
               'created_at', v_job.created_at
             )
           end,
    'checks_left', greatest(0, 10 - v_used),
    'now', now()
  );
end $$;

revoke all on function public._shop_verify_norm(text) from public, anon, authenticated;
revoke all on function public._shop_verify_new_code() from public, anon, authenticated;
revoke all on function public._shop_url_key(text) from public, anon, authenticated;
revoke all on function public._shop_verify_state(uuid) from public, anon, authenticated;
grant execute on function public._shop_verify_norm(text) to service_role;
grant execute on function public._shop_verify_new_code() to service_role;
grant execute on function public._shop_url_key(text) to service_role;
grant execute on function public._shop_verify_state(uuid) to service_role;

-- ── signed-in user: get (or make) the code for my connected shop ────────────
create or replace function public.shop_verify_start()
returns jsonb
language plpgsql
security definer
set search_path = public
set statement_timeout = '8s'
as $$
declare
  v_uid   uuid := auth.uid();
  v_shop  bigint;
  v       public.user_shop_verifications%rowtype;
  v_n     int;
  v_try   int := 0;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;

  select p.shopee_shop_id into v_shop
    from public.user_store_profiles p
   where p.user_id = v_uid;
  if v_shop is null or v_shop <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_shop');
  end if;

  select * into v
    from public.user_shop_verifications x
   where x.user_id = v_uid and x.shop_id = v_shop
     for update;

  if found then
    if v.verified_at is null and v.code_expires_at <= now() then
      -- Expired: a fresh code and a fresh 7 days.
      loop
        v_try := v_try + 1;
        begin
          update public.user_shop_verifications
             set code = public._shop_verify_new_code(),
                 code_expires_at = now() + interval '7 days',
                 last_result = null,
                 updated_at = now()
           where id = v.id;
          exit;
        exception when unique_violation then
          if v_try >= 5 then raise; end if;
        end;
      end loop;
    end if;
    return public._shop_verify_state(v_uid);
  end if;

  -- A user's shop id is theirs to change, so cap how many rows one account
  -- can leave behind.
  select count(*)::int into v_n
    from public.user_shop_verifications x
   where x.user_id = v_uid;
  if v_n >= 20 then
    return jsonb_build_object('ok', false, 'reason', 'too_many_shops');
  end if;

  loop
    v_try := v_try + 1;
    begin
      insert into public.user_shop_verifications
        (user_id, shop_id, code, code_expires_at)
      values
        (v_uid, v_shop, public._shop_verify_new_code(), now() + interval '7 days')
      on conflict (user_id, shop_id) do nothing;
      exit;
    exception when unique_violation then
      -- Same code drawn for another row. Draw again.
      if v_try >= 5 then raise; end if;
    end;
  end loop;

  return public._shop_verify_state(v_uid);
end $$;

comment on function public.shop_verify_start() is
  'Verifikasi toko: return the active code for the caller''s connected shop, '
  'creating one (7-day expiry) when there is none or it has expired.';

-- ── signed-in user: ask the Mac worker to read my shop description ──────────
create or replace function public.shop_verify_check()
returns jsonb
language plpgsql
security definer
set search_path = public
set statement_timeout = '8s'
as $$
declare
  v_uid   uuid := auth.uid();
  v_shop  bigint;
  v_name  text;
  v       public.user_shop_verifications%rowtype;
  v_job   public.ext_shop_scrape_jobs%rowtype;
  v_used  int;
  v_open  int;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;

  select p.shopee_shop_id, coalesce(p.shopee_store_name, '')
    into v_shop, v_name
    from public.user_store_profiles p
   where p.user_id = v_uid;
  if v_shop is null or v_shop <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_shop');
  end if;

  select * into v
    from public.user_shop_verifications x
   where x.user_id = v_uid and x.shop_id = v_shop;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_code');
  end if;
  if v.verified_at is not null then
    return public._shop_verify_state(v_uid);
  end if;
  if v.code_expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'no_code');
  end if;

  select * into v_job
    from public.ext_shop_scrape_jobs j
   where j.kind = 'verify'
     and j.user_id = v_uid
     and j.shop_id = v_shop
     and j.status in ('pending', 'claimed')
   order by j.created_at desc
   limit 1
     for update;
  if found then
    if v_job.created_at > now() - interval '1 day' then
      -- A check is already waiting. Do not stack another read on Shopee.
      return public._shop_verify_state(v_uid);
    end if;
    update public.ext_shop_scrape_jobs
       set status = 'failed', finished_at = now(), error = 'expired'
     where id = v_job.id;
  end if;

  -- Per day, per user. Every job is one read on our shared Shopee session.
  select count(*)::int into v_used
    from public.ext_shop_scrape_jobs j
   where j.kind = 'verify'
     and j.user_id = v_uid
     and j.created_at > now() - interval '1 day';
  if v_used >= 10 then
    return public._shop_verify_state(v_uid)
           || jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;

  -- Whole queue. If checks pile up faster than one Mac can read, say so
  -- instead of queueing reads nobody is waiting for any more.
  select count(*)::int into v_open
    from public.ext_shop_scrape_jobs j
   where j.kind = 'verify'
     and j.status in ('pending', 'claimed');
  if v_open >= 30 then
    return public._shop_verify_state(v_uid)
           || jsonb_build_object('ok', false, 'reason', 'busy');
  end if;

  begin
    insert into public.ext_shop_scrape_jobs
      (client_id, user_id, kind, source_url, shop_id, store_name, status)
    values (
      v_uid,
      v_uid,
      'verify',
      -- Built from the numeric id. The worker opens this and nothing the
      -- user typed.
      'https://shopee.co.id/shop/' || v_shop::text,
      v_shop,
      left(v_name, 200),
      'pending'
    );
  exception when unique_violation then
    -- Two tabs asked at once. The other one's job stands.
    null;
  end;

  return public._shop_verify_state(v_uid);
end $$;

comment on function public.shop_verify_check() is
  'Verifikasi toko: queue one storefront read for the caller''s connected '
  'shop. One open job at a time, 10 per user per day.';

-- ── signed-in user: where am I ──────────────────────────────────────────────
create or replace function public.shop_verify_status()
returns jsonb
language sql
stable
security definer
set search_path = public
set statement_timeout = '5s'
as $$
  select public._shop_verify_state(auth.uid());
$$;

comment on function public.shop_verify_status() is
  'Verifikasi toko: state for the caller''s connected shop (code, open job, '
  'last result, verified_at).';

revoke all on function public.shop_verify_start() from public, anon;
revoke all on function public.shop_verify_check() from public, anon;
revoke all on function public.shop_verify_status() from public, anon;
grant execute on function public.shop_verify_start() to authenticated, service_role;
grant execute on function public.shop_verify_check() to authenticated, service_role;
grant execute on function public.shop_verify_status() to authenticated, service_role;

-- ── public profile: which of this user's PUBLIC shop links are verified ─────
-- My Toko's shop is private, so this never returns a shop the user has not
-- already put on their public profile. It returns the matching link URLs only.
create or replace function public.shop_verify_public(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
set statement_timeout = '5s'
as $$
  select coalesce(jsonb_agg(distinct l.url), '[]'::jsonb)
    from (
      select sa.url
        from public.student_account sa
       where sa.student_id = p_user_id
         and sa.kind = 'shop'
         and sa.active
         and sa.platform = 'shopee'
      union all
      select coalesce(up.public_shopee_url, up.shopee_store_url)
        from public.user_profiles up
       where up.user_id = p_user_id
    ) l
    join public.user_shop_verifications v
      on v.user_id = p_user_id
     and v.verified_at is not null
     and public._shop_url_key(l.url) in (
           'id:' || v.shop_id::text,
           'u:' || lower(v.shop_username)
         )
   where l.url is not null;
$$;

comment on function public.shop_verify_public(uuid) is
  'Public profile: URLs among this user''s public Shopee links whose shop is '
  'verified. Never exposes a shop that is not already on the public profile.';

revoke all on function public.shop_verify_public(uuid) from public;
grant execute on function public.shop_verify_public(uuid) to anon, authenticated, service_role;

-- ── claim (Mac / service_role): verify jobs only ────────────────────────────
create or replace function public.claim_shop_verify_jobs(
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

  -- A verify read takes seconds. A lease older than 3 minutes is a dead worker.
  update public.ext_shop_scrape_jobs
     set status = 'pending',
         claimed_by = null,
         claimed_at = null
   where kind = 'verify'
     and status = 'claimed'
     and claimed_at < now() - interval '3 minutes';

  with next as (
    select j.id
      from public.ext_shop_scrape_jobs j
     where j.kind = 'verify'
       and j.status = 'pending'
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
     returning j.id, j.shop_id, j.source_url, j.created_at
  )
  -- The code is deliberately not returned. The worker reads and reports; it
  -- is never told what to look for.
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', c.id,
             'shop_id', c.shop_id,
             'source_url', c.source_url,
             'created_at', c.created_at
           )
         ), '[]'::jsonb)
    into v_out
    from claimed c;

  return coalesce(v_out, '[]'::jsonb);
end $$;

comment on function public.claim_shop_verify_jobs(text, int) is
  'Mac poller: lease pending Verifikasi toko jobs. service_role only.';

revoke all on function public.claim_shop_verify_jobs(text, int) from public, anon, authenticated;
grant execute on function public.claim_shop_verify_jobs(text, int) to service_role;

-- ── complete (Mac / service_role): the match happens here ───────────────────
create or replace function public.complete_shop_verify(
  p_job_id      uuid,
  p_host        text,
  p_ok          boolean,
  p_description text default null,
  p_error       text default null,
  p_username    text default null,
  p_store_name  text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
set statement_timeout = '10s'
as $$
declare
  v_job    public.ext_shop_scrape_jobs%rowtype;
  v        public.user_shop_verifications%rowtype;
  v_host   text := left(nullif(btrim(coalesce(p_host, '')), ''), 80);
  v_shop   bigint;
  v_result text;
begin
  if p_job_id is null or v_host is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_args');
  end if;

  select * into v_job
    from public.ext_shop_scrape_jobs
   where id = p_job_id
     and kind = 'verify'
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_job.status not in ('claimed', 'pending') then
    return jsonb_build_object('ok', true, 'status', v_job.status, 'already', true);
  end if;
  if v_job.status = 'claimed' and v_job.claimed_by is distinct from v_host then
    return jsonb_build_object('ok', false, 'reason', 'not_owner');
  end if;

  select * into v
    from public.user_shop_verifications x
   where x.user_id = v_job.user_id and x.shop_id = v_job.shop_id
     for update;

  select p.shopee_shop_id into v_shop
    from public.user_store_profiles p
   where p.user_id = v_job.user_id;

  if v.id is null then
    v_result := 'no_code';
  elsif v_shop is distinct from v_job.shop_id then
    -- The user moved to another shop while this job waited.
    v_result := 'shop_mismatch';
  elsif not coalesce(p_ok, false) then
    -- No read happened. Say why, and never call it "code not found".
    v_result := case
                  when lower(coalesce(p_error, '')) like 'blocked%' then 'blocked'
                  else 'read_failed'
                end;
  elsif v.code_expires_at <= v_job.created_at then
    v_result := 'code_not_found';
  elsif position(public._shop_verify_norm(v.code)
                 in public._shop_verify_norm(left(coalesce(p_description, ''), 20000))) > 0 then
    v_result := 'verified';
  else
    v_result := 'code_not_found';
  end if;

  if v.id is not null then
    update public.user_shop_verifications
       set last_checked_at = now(),
           last_result     = v_result,
           verified_at     = case when v_result = 'verified'
                                  then coalesce(verified_at, now())
                                  else verified_at end,
           method          = case when v_result = 'verified'
                                  then 'shop_description'
                                  else method end,
           shop_username   = case when v_result = 'verified'
                                  then coalesce(left(nullif(lower(btrim(p_username)), ''), 80), shop_username)
                                  else shop_username end,
           store_name      = case when v_result = 'verified'
                                  then coalesce(left(nullif(btrim(p_store_name), ''), 200), store_name)
                                  else store_name end,
           updated_at      = now()
     where id = v.id;
  end if;

  update public.ext_shop_scrape_jobs
     set status      = case when v_result = 'verified' then 'done' else 'failed' end,
         finished_at = now(),
         claimed_by  = coalesce(claimed_by, v_host),
         error       = case
                         when v_result = 'verified' then null
                         when v_result in ('blocked', 'read_failed')
                           then left(v_result || coalesce(': ' || nullif(btrim(p_error), ''), ''), 400)
                         else v_result
                       end
   where id = p_job_id;

  return jsonb_build_object(
    'ok', true,
    'status', case when v_result = 'verified' then 'done' else 'failed' end,
    'result', v_result
  );
end $$;

comment on function public.complete_shop_verify(uuid, text, boolean, text, text, text, text) is
  'Mac: report one storefront read for a Verifikasi toko job. Compares the '
  'description with the stored code (case, whitespace and dash insensitive) '
  'and sets verified_at. service_role only. The description is not stored.';

revoke all on function public.complete_shop_verify(uuid, text, boolean, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.complete_shop_verify(uuid, text, boolean, text, text, text, text)
  to service_role;

notify pgrst, 'reload schema';
commit;
