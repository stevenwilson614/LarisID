-- Stage 2 cases for Verifikasi toko (supabase/migrations/20261231120000_shop_verification.sql).
--
-- NOT a standalone script. scripts/test-shop-verify-stage2.sh runs it in the
-- middle of one transaction that ends in ROLLBACK: after the migration body,
-- before the rollback file. It creates throwaway users and jobs that never
-- commit. Case numbers follow the plan's stage 2 table (2.1 to 2.10); 2.11 is
-- checked by the harness after the rollback file.

create temp table _sv_results (
  seq     serial,
  case_id text,
  name    text,
  pass    boolean,
  detail  text
) on commit drop;

create temp table _sv_ctx (k text primary key, v text) on commit drop;

create function pg_temp.sv_ok(p_case text, p_name text, p_pass boolean, p_detail text default '')
returns void language sql as $$
  insert into _sv_results (case_id, name, pass, detail)
  values (p_case, p_name, coalesce(p_pass, false), left(coalesce(p_detail, ''), 300));
$$;

create function pg_temp.sv_get(p_k text) returns text language sql as $$
  select v from _sv_ctx where k = p_k;
$$;

-- Become a signed-in user the way PostgREST does: JWT claims + role.
-- Callers must `reset role;` afterwards.
create function pg_temp.sv_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  perform set_config(
    'request.jwt.claims',
    case when p_user is null then ''
         else json_build_object('sub', p_user, 'role', 'authenticated')::text end,
    true
  );
  if p_user is null then
    set local role anon;
  else
    set local role authenticated;
  end if;
end $$;

-- Forget earlier checks so each case starts clean (and under the daily limit).
create function pg_temp.sv_reset(p_user uuid) returns void language plpgsql as $$
begin
  delete from public.ext_shop_scrape_jobs where kind = 'verify' and user_id = p_user;
  update public.user_shop_verifications
     set verified_at = null, method = null, last_result = null,
         last_checked_at = null, shop_username = null, store_name = null
   where user_id = p_user;
end $$;

-- One full round: the user asks for a check, the "worker" leases the job and
-- reports what it read.
create function pg_temp.sv_cycle(
  p_user uuid,
  p_description text,
  p_ok boolean default true,
  p_error text default null,
  p_username text default null
) returns jsonb language plpgsql as $$
declare
  v_check jsonb;
  v_claim jsonb;
  v_done  jsonb;
begin
  perform pg_temp.sv_as(p_user);
  v_check := public.shop_verify_check();
  reset role;
  v_claim := public.claim_shop_verify_jobs('sv-test-host', 1);
  if jsonb_array_length(v_claim) = 0 then
    return jsonb_build_object('check', v_check, 'claim', v_claim, 'done', null);
  end if;
  v_done := public.complete_shop_verify(
    (v_claim->0->>'id')::uuid, 'sv-test-host', p_ok, p_description, p_error, p_username, 'Toko Tes A'
  );
  return jsonb_build_object('check', v_check, 'claim', v_claim, 'done', v_done);
end $$;

-- ── fixtures ────────────────────────────────────────────────────────────────
do $$
declare
  u1 uuid := gen_random_uuid();
  u2 uuid := gen_random_uuid();
  u3 uuid := gen_random_uuid();
begin
  insert into _sv_ctx values
    ('u1', u1::text), ('u2', u2::text), ('u3', u3::text),
    ('shop_x', '990000000001'), ('shop_y', '990000000002');
  insert into auth.users (id) values (u1), (u2), (u3);
  -- Account 1 and account 2 both connect Store A. Account 3 has no shop.
  insert into public.user_store_profiles (user_id, shopee_store_name, shopee_shop_id, source_url)
  values (u1, 'Toko Tes A', 990000000001, 'https://shopee.co.id/shop/990000000001'),
         (u2, 'Toko Tes A', 990000000001, 'https://shopee.co.id/shop/990000000001');
end $$;

-- ── 2.1 shop_verify_start twice → same code ─────────────────────────────────
do $$
declare
  u1 uuid := pg_temp.sv_get('u1')::uuid;
  u3 uuid := pg_temp.sv_get('u3')::uuid;
  r1 jsonb; r2 jsonb; r3 jsonb; r0 jsonb;
begin
  perform pg_temp.sv_as(u1);
  r1 := public.shop_verify_start();
  r2 := public.shop_verify_start();
  reset role;
  insert into _sv_ctx values ('code1', r1->>'code');
  perform pg_temp.sv_ok('2.1', 'start twice returns the same code',
    (r1->>'ok')::boolean and r1->>'code' is not null and r1->>'code' = r2->>'code',
    format('%s / %s', r1->>'code', r2->>'code'));
  perform pg_temp.sv_ok('2.1', 'code looks like LARIS- plus 6 safe characters',
    (r1->>'code') ~ '^LARIS-[BCDFGHJKMNPQRSTVWXYZ2-9]{6}$', r1->>'code');
  perform pg_temp.sv_ok('2.1', 'code expires in 7 days',
    (r1->>'code_expires_at')::timestamptz between now() + interval '6 days 23 hours'
                                              and now() + interval '7 days 1 hour',
    r1->>'code_expires_at');
  perform pg_temp.sv_ok('2.1', 'new code starts unverified with no job',
    (r1->>'verified')::boolean = false and r1->'job' = 'null'::jsonb
      and (r1->>'shop_id')::bigint = 990000000001,
    r1::text);

  perform pg_temp.sv_as(u3);
  r3 := public.shop_verify_start();
  reset role;
  perform pg_temp.sv_ok('2.1', 'user with no connected shop gets no_shop',
    (r3->>'ok')::boolean = false and r3->>'reason' = 'no_shop', r3::text);

  -- No JWT at all (service call without a user).
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  r0 := public.shop_verify_start();
  perform pg_temp.sv_ok('2.1', 'no signed-in user gets not_signed_in',
    (r0->>'ok')::boolean = false and r0->>'reason' = 'not_signed_in', r0::text);
end $$;

-- ── 2.2 code past expiry → new code ─────────────────────────────────────────
do $$
declare
  u1 uuid := pg_temp.sv_get('u1')::uuid;
  old_code text := pg_temp.sv_get('code1');
  s jsonb; c jsonb; r jsonb;
begin
  update public.user_shop_verifications
     set code_expires_at = now() - interval '1 minute'
   where user_id = u1;
  perform pg_temp.sv_as(u1);
  s := public.shop_verify_status();
  c := public.shop_verify_check();
  r := public.shop_verify_start();
  reset role;
  perform pg_temp.sv_ok('2.2', 'expired code is not handed out by status',
    (s->>'ok')::boolean and s->>'code' is null, s::text);
  perform pg_temp.sv_ok('2.2', 'check with an expired code is refused (no_code)',
    (c->>'ok')::boolean = false and c->>'reason' = 'no_code', c::text);
  perform pg_temp.sv_ok('2.2', 'start issues a new code after expiry',
    r->>'code' is not null and r->>'code' <> old_code
      and (r->>'code_expires_at')::timestamptz > now() + interval '6 days',
    format('old %s new %s', old_code, r->>'code'));
  update _sv_ctx set v = r->>'code' where k = 'code1';
end $$;

-- ── 2.3 description contains the code → verified ────────────────────────────
do $$
declare
  u1 uuid := pg_temp.sv_get('u1')::uuid;
  code text := pg_temp.sv_get('code1');
  tail text := substr(code, 7);
  variants text[][] := array[
    ['exact', code],
    ['lowercase', lower(code)],
    ['extra spaces', 'LARIS - ' || substr(tail, 1, 3) || '  ' || substr(tail, 4)],
    ['surrounded by text', 'Selamat datang di toko kami!' || code || 'Terima kasih sudah mampir.'],
    ['own line among others', E'Buka 08.00-17.00\n' || code || E'\nChat dulu sebelum order ya'],
    ['en dash from a phone keyboard', U&'LARIS\2013' || tail],
    ['non-breaking and zero-width spaces', U&'LARIS-\00A0' || substr(tail, 1, 2) || U&'\200B' || substr(tail, 3)],
    ['at the very end of a long description', repeat('Produk original, garansi resmi. ', 300) || code]
  ];
  i int;
  r jsonb; s jsonb;
  v public.user_shop_verifications%rowtype;
  j public.ext_shop_scrape_jobs%rowtype;
begin
  for i in 1 .. array_length(variants, 1) loop
    perform pg_temp.sv_reset(u1);
    r := pg_temp.sv_cycle(u1, variants[i][2], true, null, 'TokoTes.A');
    select * into v from public.user_shop_verifications where user_id = u1;
    select * into j from public.ext_shop_scrape_jobs where id = (r->'claim'->0->>'id')::uuid;
    perform pg_temp.sv_ok('2.3', 'verified: ' || variants[i][1],
      r->'done'->>'result' = 'verified' and v.verified_at is not null
        and v.method = 'shop_description' and v.last_result = 'verified'
        and j.status = 'done' and j.error is null,
      coalesce(r->'done'->>'result', r::text));
  end loop;

  perform pg_temp.sv_as(u1);
  s := public.shop_verify_status();
  reset role;
  perform pg_temp.sv_ok('2.3', 'status says verified and stops showing the code',
    (s->>'verified')::boolean and s->>'code' is null and s->>'verified_at' is not null
      and s->'job' = 'null'::jsonb,
    s::text);
  perform pg_temp.sv_ok('2.3', 'username from the worker is stored lower-case',
    v.shop_username = 'tokotes.a' and v.store_name = 'Toko Tes A', v.shop_username);

  -- Verified stays verified: a later check does not queue another read.
  perform pg_temp.sv_as(u1);
  s := public.shop_verify_check();
  reset role;
  perform pg_temp.sv_ok('2.3', 'check on a verified shop queues nothing',
    (s->>'verified')::boolean and s->'job' = 'null'::jsonb
      and not exists (select 1 from public.ext_shop_scrape_jobs
                       where kind = 'verify' and user_id = u1 and status in ('pending', 'claimed')),
    s::text);
end $$;

-- ── 2.4 description without the code → not verified, reason recorded ────────
do $$
declare
  u1 uuid := pg_temp.sv_get('u1')::uuid;
  u2 uuid := pg_temp.sv_get('u2')::uuid;
  code text := pg_temp.sv_get('code1');
  code2 text;
  r jsonb; r2 jsonb;
  v public.user_shop_verifications%rowtype;
  j public.ext_shop_scrape_jobs%rowtype;
  rec record;
begin
  perform pg_temp.sv_as(u2);
  r2 := public.shop_verify_start();
  reset role;
  code2 := r2->>'code';
  insert into _sv_ctx values ('code2', code2);
  perform pg_temp.sv_ok('2.4', 'two users on the same shop get different codes',
    code2 is not null and code2 <> code, format('%s vs %s', code, code2));

  for rec in
    select * from (values
      ('no code in the text', 'Toko biasa. Buka setiap hari.'::text),
      ('empty description', ''),
      ('description missing (null)', null),
      ('another user''s code', 'Halo ' || code2),
      ('one character off', left(code, 11) || case when right(code, 1) = 'B' then 'C' else 'B' end),
      ('code cut short', left(code, 10)),
      ('prefix only', 'LARIS-')
    ) as t(label, body)
  loop
    perform pg_temp.sv_reset(u1);
    r := pg_temp.sv_cycle(u1, rec.body);
    select * into v from public.user_shop_verifications where user_id = u1;
    select * into j from public.ext_shop_scrape_jobs where id = (r->'claim'->0->>'id')::uuid;
    perform pg_temp.sv_ok('2.4', 'not verified: ' || rec.label,
      r->'done'->>'result' = 'code_not_found' and v.verified_at is null
        and v.last_result = 'code_not_found' and v.last_checked_at is not null
        and j.status = 'failed' and j.error = 'code_not_found',
      coalesce(r->'done'->>'result', r::text));
  end loop;

  -- The worker could not read. That is never "code not found", even if the
  -- text it sends along happens to contain the code.
  perform pg_temp.sv_reset(u1);
  r := pg_temp.sv_cycle(u1, code, false, 'blocked');
  select * into v from public.user_shop_verifications where user_id = u1;
  perform pg_temp.sv_ok('2.4', 'blocked read is recorded as blocked, not verified',
    r->'done'->>'result' = 'blocked' and v.verified_at is null and v.last_result = 'blocked',
    (r->'done')::text);

  perform pg_temp.sv_reset(u1);
  r := pg_temp.sv_cycle(u1, null, false, 'no_cdp');
  select * into v from public.user_shop_verifications where user_id = u1;
  perform pg_temp.sv_ok('2.4', 'failed read is recorded as read_failed',
    r->'done'->>'result' = 'read_failed' and v.verified_at is null and v.last_result = 'read_failed',
    (r->'done')::text);

  -- Account 2 never edited the shop. Account 1's code in the description
  -- must not verify account 2 (plan case 3.10 at the database level).
  perform pg_temp.sv_reset(u2);
  r := pg_temp.sv_cycle(u2, 'Toko kami ' || code);
  select * into v from public.user_shop_verifications where user_id = u2;
  perform pg_temp.sv_ok('2.4', 'account 2 is not verified by account 1''s code',
    r->'done'->>'result' = 'code_not_found' and v.verified_at is null,
    (r->'done')::text);

  -- Finishing a job twice changes nothing.
  r2 := public.complete_shop_verify((r->'claim'->0->>'id')::uuid, 'sv-test-host', true, code2);
  select * into v from public.user_shop_verifications where user_id = u2;
  perform pg_temp.sv_ok('2.4', 'a finished job cannot be completed again',
    (r2->>'already')::boolean and v.verified_at is null, r2::text);
end $$;

-- ── 2.5 job for shop X, user now connected to shop Y → not verified ─────────
do $$
declare
  u1 uuid := pg_temp.sv_get('u1')::uuid;
  code text := pg_temp.sv_get('code1');
  c jsonb; claim jsonb; d jsonb; s jsonb;
  v public.user_shop_verifications%rowtype;
begin
  perform pg_temp.sv_reset(u1);
  perform pg_temp.sv_as(u1);
  c := public.shop_verify_check();
  reset role;
  update public.user_store_profiles set shopee_shop_id = 990000000002 where user_id = u1;
  claim := public.claim_shop_verify_jobs('sv-test-host', 1);
  d := public.complete_shop_verify((claim->0->>'id')::uuid, 'sv-test-host', true, code);
  select * into v from public.user_shop_verifications
   where user_id = u1 and shop_id = 990000000001;
  perform pg_temp.sv_ok('2.5', 'job for shop X while connected to shop Y is not verified',
    d->>'result' = 'shop_mismatch' and v.verified_at is null and v.last_result = 'shop_mismatch',
    d::text);

  perform pg_temp.sv_as(u1);
  s := public.shop_verify_status();
  reset role;
  perform pg_temp.sv_ok('2.5', 'shop Y shows as unverified with no code yet',
    (s->>'ok')::boolean and (s->>'shop_id')::bigint = 990000000002
      and (s->>'verified')::boolean = false and s->>'code' is null,
    s::text);
  update public.user_store_profiles set shopee_shop_id = 990000000001 where user_id = u1;
end $$;

-- ── 2.6 authenticated cannot write user_shop_verifications ──────────────────
do $$
declare
  u1 uuid := pg_temp.sv_get('u1')::uuid;
  st text;
  n int;
begin
  perform pg_temp.sv_reset(u1);

  st := 'no error';
  begin
    perform pg_temp.sv_as(u1);
    insert into public.user_shop_verifications (user_id, shop_id, code, code_expires_at, verified_at)
    values (u1, 990000000077, 'LARIS-HACK22', now() + interval '1 day', now());
    reset role;
  exception when others then
    st := sqlstate; reset role;
  end;
  perform pg_temp.sv_ok('2.6', 'authenticated INSERT is denied', st = '42501', st);

  st := 'no error';
  begin
    perform pg_temp.sv_as(u1);
    update public.user_shop_verifications set verified_at = now() where user_id = u1;
    reset role;
  exception when others then
    st := sqlstate; reset role;
  end;
  select count(*) into n from public.user_shop_verifications
   where user_id = u1 and verified_at is not null;
  perform pg_temp.sv_ok('2.6', 'authenticated UPDATE (set verified_at) is denied',
    st = '42501' and n = 0, format('%s, verified rows %s', st, n));

  st := 'no error';
  begin
    perform pg_temp.sv_as(u1);
    delete from public.user_shop_verifications where user_id = u1;
    reset role;
  exception when others then
    st := sqlstate; reset role;
  end;
  perform pg_temp.sv_ok('2.6', 'authenticated DELETE is denied', st = '42501', st);

  st := 'no error';
  begin
    perform pg_temp.sv_as(null);
    perform count(*) from public.user_shop_verifications;
    reset role;
  exception when others then
    st := sqlstate; reset role;
  end;
  perform pg_temp.sv_ok('2.6', 'anon cannot even read the table', st = '42501', st);

  -- The queue table stays closed to the browser too (a user must not be able
  -- to write their own "done" verify job).
  st := 'no error';
  begin
    perform pg_temp.sv_as(u1);
    insert into public.ext_shop_scrape_jobs (client_id, user_id, kind, source_url, shop_id)
    values (u1, u1, 'verify', 'https://shopee.co.id/shop/1', 1);
    reset role;
  exception when others then
    st := sqlstate; reset role;
  end;
  perform pg_temp.sv_ok('2.6', 'authenticated cannot insert into the job queue', st = '42501', st);
end $$;

-- ── 2.7 worker RPCs are closed to authenticated and anon ────────────────────
do $$
declare
  u1 uuid := pg_temp.sv_get('u1')::uuid;
  st text;
  rec record;
  r jsonb;
begin
  for rec in
    select * from (values
      ('authenticated', 'complete_shop_verify',
       $q$select public.complete_shop_verify(gen_random_uuid(), 'x', true, 'LARIS-AAAAAA')$q$),
      ('authenticated', 'claim_shop_verify_jobs',
       $q$select public.claim_shop_verify_jobs('x', 1)$q$),
      ('authenticated', 'claim_shop_scrape_jobs',
       $q$select public.claim_shop_scrape_jobs('x', 1)$q$),
      ('authenticated', '_shop_verify_state',
       $q$select public._shop_verify_state(gen_random_uuid())$q$),
      ('authenticated', '_shop_verify_norm',
       $q$select public._shop_verify_norm('x')$q$),
      ('authenticated', '_shop_verify_new_code',
       $q$select public._shop_verify_new_code()$q$),
      ('anon', 'complete_shop_verify',
       $q$select public.complete_shop_verify(gen_random_uuid(), 'x', true, 'LARIS-AAAAAA')$q$),
      ('anon', 'claim_shop_verify_jobs',
       $q$select public.claim_shop_verify_jobs('x', 1)$q$),
      ('anon', 'shop_verify_start',
       $q$select public.shop_verify_start()$q$),
      ('anon', 'shop_verify_check',
       $q$select public.shop_verify_check()$q$),
      ('anon', 'shop_verify_status',
       $q$select public.shop_verify_status()$q$)
    ) as t(who, fn, q)
  loop
    st := 'no error';
    begin
      perform pg_temp.sv_as(case when rec.who = 'anon' then null else u1 end);
      execute rec.q;
      reset role;
    exception when others then
      st := sqlstate; reset role;
    end;
    perform pg_temp.sv_ok('2.7', format('%s cannot call %s', rec.who, rec.fn), st = '42501', st);
  end loop;

  -- The worker's own role can.
  st := 'no error';
  begin
    set local role service_role;
    r := public.claim_shop_verify_jobs('sv-test-host', 1);
    reset role;
  exception when others then
    st := sqlstate; reset role;
  end;
  perform pg_temp.sv_ok('2.7', 'service_role can call claim_shop_verify_jobs',
    st = 'no error' and jsonb_typeof(r) = 'array', st);
end $$;

-- ── 2.8 user 2 cannot read user 1's row ─────────────────────────────────────
do $$
declare
  u1 uuid := pg_temp.sv_get('u1')::uuid;
  u2 uuid := pg_temp.sv_get('u2')::uuid;
  n_other int; n_all int; n_own int; n_total int;
begin
  select count(*) into n_total from public.user_shop_verifications;
  perform pg_temp.sv_as(u2);
  select count(*) into n_other from public.user_shop_verifications where user_id = u1;
  select count(*) into n_all from public.user_shop_verifications;
  reset role;
  perform pg_temp.sv_as(u1);
  select count(*) into n_own from public.user_shop_verifications where user_id = u1;
  reset role;
  perform pg_temp.sv_ok('2.8', 'user 2 sees no rows of user 1',
    n_other = 0, format('rows of user 1 visible to user 2: %s', n_other));
  perform pg_temp.sv_ok('2.8', 'user 2 sees only their own row',
    n_all = 1 and n_total >= 2, format('visible %s of %s', n_all, n_total));
  perform pg_temp.sv_ok('2.8', 'user 1 sees their own row',
    n_own = 1, format('own rows %s', n_own));
end $$;

-- ── 2.9 daily limit ─────────────────────────────────────────────────────────
do $$
declare
  u1 uuid := pg_temp.sv_get('u1')::uuid;
  a jsonb; b jsonb; r jsonb;
  i int; n int; good int := 0;
begin
  perform pg_temp.sv_reset(u1);

  -- One open job at a time.
  perform pg_temp.sv_as(u1);
  a := public.shop_verify_check();
  b := public.shop_verify_check();
  reset role;
  select count(*) into n from public.ext_shop_scrape_jobs where kind = 'verify' and user_id = u1;
  perform pg_temp.sv_ok('2.9', 'a second check while one is waiting reuses the job',
    a->'job'->>'id' is not null and a->'job'->>'id' = b->'job'->>'id' and n = 1,
    format('jobs %s', n));

  perform pg_temp.sv_reset(u1);
  for i in 1 .. 10 loop
    r := pg_temp.sv_cycle(u1, 'belum ada kode');
    if r->'done'->>'result' = 'code_not_found' then
      good := good + 1;
    end if;
  end loop;
  perform pg_temp.sv_ok('2.9', 'ten checks in a day all run', good = 10, format('%s of 10', good));

  perform pg_temp.sv_as(u1);
  r := public.shop_verify_check();
  reset role;
  select count(*) into n from public.ext_shop_scrape_jobs where kind = 'verify' and user_id = u1;
  perform pg_temp.sv_ok('2.9', 'the eleventh check is rate_limited and queues nothing',
    (r->>'ok')::boolean = false and r->>'reason' = 'rate_limited'
      and (r->>'checks_left')::int = 0 and n = 10,
    format('%s, jobs %s', r->>'reason', n));

  -- Yesterday's checks do not count.
  update public.ext_shop_scrape_jobs
     set created_at = now() - interval '25 hours'
   where kind = 'verify' and user_id = u1;
  perform pg_temp.sv_as(u1);
  r := public.shop_verify_check();
  reset role;
  perform pg_temp.sv_ok('2.9', 'the limit clears after a day',
    (r->>'ok')::boolean and r->'job'->>'id' is not null, r::text);
end $$;

-- ── 2.10 the existing claim never returns a verify job ──────────────────────
do $$
declare
  u1 uuid := pg_temp.sv_get('u1')::uuid;
  code text := pg_temp.sv_get('code1');
  c jsonb; got jsonb; got_v jsonb;
  vid uuid; cid uuid;
  st text;
begin
  perform pg_temp.sv_reset(u1);
  perform pg_temp.sv_as(u1);
  c := public.shop_verify_check();
  reset role;
  vid := (c->'job'->>'id')::uuid;
  -- Make the verify job the oldest pending row in the whole queue, so the old
  -- claim function (which takes the oldest first) would certainly return it.
  update public.ext_shop_scrape_jobs set created_at = '2000-01-01' where id = vid;
  insert into public.ext_shop_scrape_jobs (client_id, source_url, created_at)
  values (gen_random_uuid(), 'https://shopee.co.id/shop/990000000003', '2000-01-02')
  returning id into cid;

  got := public.claim_shop_scrape_jobs('sv-test-host', 5);
  select status into st from public.ext_shop_scrape_jobs where id = vid;
  perform pg_temp.sv_ok('2.10', 'claim_shop_scrape_jobs does not return the verify job',
    not exists (select 1 from jsonb_array_elements(got) e where (e->>'id')::uuid = vid)
      and st = 'pending',
    format('returned %s jobs, verify job is %s', jsonb_array_length(got), st));
  perform pg_temp.sv_ok('2.10', 'claim_shop_scrape_jobs still returns catalog jobs',
    exists (select 1 from jsonb_array_elements(got) e where (e->>'id')::uuid = cid),
    format('returned %s jobs', jsonb_array_length(got)));

  got_v := public.claim_shop_verify_jobs('sv-test-host', 5);
  perform pg_temp.sv_ok('2.10', 'claim_shop_verify_jobs returns the verify job and only that',
    jsonb_array_length(got_v) = 1 and (got_v->0->>'id')::uuid = vid
      and (got_v->0->>'shop_id')::bigint = 990000000001,
    got_v::text);
  perform pg_temp.sv_ok('2.10', 'the worker is never told the code',
    position(code in got_v::text) = 0 and position('LARIS-' in got_v::text) = 0,
    got_v::text);
  perform pg_temp.sv_ok('2.10', 'the worker is sent the /shop/{id} address, not user text',
    got_v->0->>'source_url' = 'https://shopee.co.id/shop/990000000001',
    got_v->0->>'source_url');
  perform pg_temp.sv_ok('2.10', 'existing rows default to kind = catalog',
    not exists (select 1 from public.ext_shop_scrape_jobs
                 where kind is null or (kind <> 'catalog' and user_id is null)),
    '');
end $$;

-- ── P: public profile mark (needed for plan case 3.12) ──────────────────────
do $$
declare
  u1 uuid := pg_temp.sv_get('u1')::uuid;
  u2 uuid := pg_temp.sv_get('u2')::uuid;
  code text := pg_temp.sv_get('code1');
  r jsonb; p1 jsonb; p2 jsonb; p_anon jsonb;
begin
  perform pg_temp.sv_reset(u1);
  perform pg_temp.sv_reset(u2);
  r := pg_temp.sv_cycle(u1, code, true, null, 'tokotes.a');

  insert into public.student_account (student_id, kind, platform, handle, url)
  values (u1, 'shop', 'shopee', 'TokoTes.A', 'https://shopee.co.id/TokoTes.A?smtt=0.0.9'),
         (u1, 'shop', 'shopee', 'tokolain', 'https://shopee.co.id/tokolain'),
         (u1, 'shop', 'tokopedia', 'tokotes.a', 'https://www.tokopedia.com/tokotes.a'),
         (u2, 'shop', 'shopee', 'tokotes.a', 'https://shopee.co.id/tokotes.a');
  insert into public.user_profiles (user_id, public_shopee_url)
  values (u1, 'https://shopee.co.id/shop/990000000001');

  p1 := public.shop_verify_public(u1);
  p2 := public.shop_verify_public(u2);
  perform pg_temp.sv_ok('P', 'verified user: only the links of the verified shop are marked',
    p1 @> '["https://shopee.co.id/TokoTes.A?smtt=0.0.9", "https://shopee.co.id/shop/990000000001"]'::jsonb
      and jsonb_array_length(p1) = 2,
    p1::text);
  perform pg_temp.sv_ok('P', 'unverified user with the same link gets no mark',
    p2 = '[]'::jsonb, p2::text);

  perform pg_temp.sv_as(null);
  p_anon := public.shop_verify_public(u1);
  reset role;
  perform pg_temp.sv_ok('P', 'a signed-out visitor can read the mark', p_anon = p1, p_anon::text);

  -- A verified shop that is not on the public profile is never revealed.
  delete from public.student_account where student_id = u1;
  delete from public.user_profiles where user_id = u1;
  p1 := public.shop_verify_public(u1);
  perform pg_temp.sv_ok('P', 'a verified shop with no public link is not exposed',
    p1 = '[]'::jsonb, p1::text);
end $$;

-- ── U: address parsing used by the public mark ──────────────────────────────
do $$
declare
  rec record;
  got text;
begin
  for rec in
    select * from (values
      ('https://shopee.co.id/velocefee', 'u:velocefee'),
      ('https://shopee.co.id/Toko.Tes_01/', 'u:toko.tes_01'),
      ('shopee.co.id/tokotes?x=1#y', 'u:tokotes'),
      ('https://www.shopee.co.id/shop/123456', 'id:123456'),
      ('https://shopee.co.id/shop/123456/search?page=0', 'id:123456'),
      ('https://shopee.co.id/evil?next=/shop/123456', 'u:evil'),
      ('https://shopee.co.id.evil.com/shop/123456', null),
      ('https://evil.com/shopee.co.id/shop/123456', null),
      ('https://shopee.co.id/Baju-Anak-i.1.2/extra', null),
      ('https://www.tokopedia.com/tokotes', null),
      ('', null),
      (null, null)
    ) as t(url, want)
  loop
    got := public._shop_url_key(rec.url);
    perform pg_temp.sv_ok('U', format('address key for %s', coalesce(rec.url, '(null)')),
      got is not distinct from rec.want, coalesce(got, '(null)'));
  end loop;
end $$;
