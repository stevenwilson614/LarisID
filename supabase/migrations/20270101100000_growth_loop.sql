-- Growth loop: job heartbeats, weekly scoreboard, Search Console / Cloudflare /
-- citation / crawler tables. Service role and postgres only. No secrets.

create table if not exists public.growth_job_runs (
  id         bigint generated always as identity primary key,
  job_name   text not null,
  ok         boolean not null,
  detail     text,
  ran_at     timestamptz not null default now()
);

create index if not exists growth_job_runs_job_ran_idx
  on public.growth_job_runs (job_name, ran_at desc);

create table if not exists public.growth_expected_jobs (
  job_name    text primary key,
  max_age     interval not null,
  required    boolean not null default true,
  armed_at    timestamptz not null default now(),
  note        text
);

create table if not exists public.growth_alerts (
  alert_key  text primary key,
  sent_at    timestamptz not null default now(),
  message    text
);

create table if not exists public.growth_gsc_rows (
  week_start   date not null,
  query        text not null default '',
  page         text not null default '',
  clicks       integer not null default 0,
  impressions  integer not null default 0,
  position     numeric,
  pulled_at    timestamptz not null default now(),
  primary key (week_start, query, page)
);

create table if not exists public.growth_cf_rows (
  week_start  date not null,
  path        text not null default '',
  referrer    text not null default '',
  views       integer not null default 0,
  pulled_at   timestamptz not null default now(),
  primary key (week_start, path, referrer)
);

create table if not exists public.growth_citation_checks (
  id            bigint generated always as identity primary key,
  checked_at    timestamptz not null default now(),
  question      text not null,
  cited         boolean not null,
  cited_url     text,
  competitors   text[] not null default '{}',
  excerpt       text
);

create index if not exists growth_citation_checks_q_idx
  on public.growth_citation_checks (question, checked_at desc);

create table if not exists public.growth_crawler_days (
  day         date not null,
  crawler     text not null,
  page_group  text not null,
  fetches     integer not null default 0,
  primary key (day, crawler, page_group)
);

create table if not exists public.growth_settings (
  key    text primary key,
  value  jsonb not null
);

alter table public.growth_job_runs enable row level security;
alter table public.growth_expected_jobs enable row level security;
alter table public.growth_alerts enable row level security;
alter table public.growth_gsc_rows enable row level security;
alter table public.growth_cf_rows enable row level security;
alter table public.growth_citation_checks enable row level security;
alter table public.growth_crawler_days enable row level security;
alter table public.growth_settings enable row level security;

insert into public.growth_expected_jobs (job_name, max_age, required, note) values
  ('seo-refresh', interval '8 days', true, 'Weekly SEO refresh GitHub Action'),
  ('seo-weekly-agent', interval '8 days', true, 'Monday laptop drafting agent'),
  ('growth-data', interval '8 days', false, 'Search Console, Cloudflare, citation pulls'),
  ('growth-digest', interval '8 days', true, 'Monday scoreboard digest'),
  ('crawler-rollup', interval '36 hours', true, 'Nightly AI/Google crawler roll-up')
on conflict (job_name) do nothing;

insert into public.growth_settings (key, value) values
  ('riset_gate', '{"min_gsc_weeks": 4, "min_clicks": 1, "min_arrivals": 1}'::jsonb),
  ('gates', '{"baseline_week": 180, "x2_week": 360, "x10_week": 1800, "signin_rate": 0.31}'::jsonb)
on conflict (key) do nothing;

create or replace function public.growth_record_job(
  p_job text,
  p_ok boolean,
  p_detail text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.growth_job_runs (job_name, ok, detail)
  values (left(trim(p_job), 80), coalesce(p_ok, false), left(p_detail, 2000));
end;
$$;

create or replace function public.growth_channel(p_utm text, p_referrer text)
returns text
language sql
immutable
as $$
  select case
    when lower(coalesce(p_utm, '')) ~ 'chatgpt|openai|perplexity|claude|gemini'
      or lower(coalesce(p_referrer, '')) ~ 'chatgpt\.com|chat\.openai\.com|openai\.com|perplexity\.ai|claude\.ai|gemini\.google'
      then 'chatgpt'
    when lower(coalesce(p_utm, '')) ~ 'google'
      or lower(coalesce(p_referrer, '')) ~ 'google\.'
      then 'google'
    when lower(coalesce(p_utm, '')) = 'riset'
      or lower(coalesce(p_referrer, '')) like '%larisid.com/riset%'
      then 'riset'
    when lower(coalesce(p_referrer, '')) like '%larisid.com/perbandingan%'
      then 'comparison'
    when lower(coalesce(p_referrer, '')) ~ 'instagram|tiktok|facebook|l\.instagram|fb\.com'
      then 'social'
    when coalesce(nullif(trim(p_referrer), ''), '(direct)') in ('(direct)', '')
      then 'direct'
    else 'other'
  end
$$;

create or replace function public.growth_burst_visitors(p_from timestamptz, p_to timestamptz)
returns table (visitor_id text)
language sql
stable
security definer
set search_path = public
as $$
  with firsts as (
    select pv.visitor_id, min(pv.created_at) as first_at
    from public.page_views pv
    group by pv.visitor_id
  ),
  silent as (
    select f.visitor_id, f.first_at
    from firsts f
    where f.first_at >= p_from and f.first_at < p_to
      and not exists (
        select 1 from public.client_events e where e.visitor_id = f.visitor_id
      )
  ),
  buckets as (
    select to_timestamp(floor(extract(epoch from first_at) / 120) * 120) as bucket
    from silent
    group by 1
    having count(*) >= 20
  )
  select s.visitor_id
  from silent s
  join buckets b
    on to_timestamp(floor(extract(epoch from s.first_at) / 120) * 120) = b.bucket;
$$;

create or replace function public.growth_week_start(p_at timestamptz default now())
returns date
language sql
stable
as $$
  select (date_trunc('week', p_at at time zone 'Asia/Jakarta'))::date;
$$;

create or replace function public.growth_scoreboard(p_week_start date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  -- Monday digest reports the week that just ended, not the Monday morning that just started.
  v_week date := coalesce(p_week_start, public.growth_week_start(now()) - 7);
  v_prev date := v_week - 7;
  v_from timestamptz := (v_week::timestamp at time zone 'Asia/Jakarta');
  v_to timestamptz := ((v_week + 7)::timestamp at time zone 'Asia/Jakarta');
  v_pfrom timestamptz := (v_prev::timestamp at time zone 'Asia/Jakarta');
  v_gates jsonb := coalesce((select value from public.growth_settings where key = 'gates'), '{}'::jsonb);
  v_this jsonb;
  v_last jsonb;
begin
  v_this := public.growth_scoreboard_window(v_from, v_to);
  v_last := public.growth_scoreboard_window(v_pfrom, v_from);
  return jsonb_build_object(
    'week_start', v_week,
    'prev_week_start', v_prev,
    'this_week', v_this,
    'last_week', v_last,
    'gates', v_gates,
    'x2_progress', round(((v_this->>'id_new')::numeric / nullif((v_gates->>'x2_week')::numeric, 0)), 3),
    'x10_progress', round(((v_this->>'id_new')::numeric / nullif((v_gates->>'x10_week')::numeric, 0)), 3)
  );
end;
$$;

create or replace function public.growth_scoreboard_window(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  with firsts as (
    select distinct on (pv.visitor_id)
      pv.visitor_id,
      pv.created_at,
      pv.geo_country,
      pv.utm_source,
      pv.referrer,
      pv.user_id
    from public.page_views pv
    order by pv.visitor_id, pv.created_at
  ),
  bursts as (
    select visitor_id from public.growth_burst_visitors(p_from, p_to)
  ),
  newcomers as (
    select f.*,
      public.growth_channel(f.utm_source, f.referrer) as channel,
      (
        f.user_id is not null
        or exists (
          select 1 from public.page_views p2
          where p2.visitor_id = f.visitor_id and p2.user_id is not null
        )
        or exists (
          select 1 from public.client_events e
          where e.visitor_id = f.visitor_id and e.user_id is not null
        )
      ) as signed_in
    from firsts f
    where f.created_at >= p_from and f.created_at < p_to
      and upper(coalesce(f.geo_country, '')) = 'ID'
      and not exists (select 1 from bursts b where b.visitor_id = f.visitor_id)
  ),
  by_channel as (
    select channel,
      count(*)::int as visitors,
      count(*) filter (where signed_in)::int as signins
    from newcomers
    group by channel
  )
  select jsonb_build_object(
    'id_new', (select count(*) from newcomers),
    'id_signins', (select count(*) from newcomers where signed_in),
    'signin_rate', case when (select count(*) from newcomers) = 0 then null
      else round((select count(*) from newcomers where signed_in)::numeric / (select count(*) from newcomers), 3) end,
    'bursts_excluded', (select count(*) from bursts),
    'comparison_arrivals', (select count(*) from newcomers where channel = 'comparison'
      or lower(coalesce(referrer, '')) like '%larisid.com/perbandingan%'),
    'riset_arrivals', (select count(*) from newcomers where channel = 'riset'
      or lower(coalesce(utm_source, '')) = 'riset'
      or lower(coalesce(referrer, '')) like '%larisid.com/riset%'),
    'channels', coalesce((
      select jsonb_object_agg(channel, jsonb_build_object('visitors', visitors, 'signins', signins))
      from by_channel
    ), '{}'::jsonb)
  ) into v;
  return v;
end;
$$;

create or replace function public.growth_missed_jobs()
returns table (job_name text, max_age interval, last_ok timestamptz, note text)
language sql
stable
security definer
set search_path = public
as $$
  select e.job_name, e.max_age, s.last_ok, e.note
  from public.growth_expected_jobs e
  left join lateral (
    select max(r.ran_at) as last_ok
    from public.growth_job_runs r
    where r.job_name = e.job_name and r.ok
  ) s on true
  where e.required
    and now() > e.armed_at + e.max_age
    and (s.last_ok is null or s.last_ok < now() - e.max_age);
$$;

create or replace function public.growth_chatgpt_drop()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_this int;
  v_prev int;
  v_to timestamptz := now();
  v_mid timestamptz := now() - interval '7 days';
  v_from timestamptz := now() - interval '14 days';
begin
  v_this := coalesce((public.growth_scoreboard_window(v_mid, v_to) -> 'channels' -> 'chatgpt' ->> 'visitors')::int, 0);
  v_prev := coalesce((public.growth_scoreboard_window(v_from, v_mid) -> 'channels' -> 'chatgpt' ->> 'visitors')::int, 0);
  return jsonb_build_object(
    'this_week', v_this,
    'last_week', v_prev,
    'dropped', v_prev >= 20 and v_this < (v_prev * 0.6)
  );
end;
$$;

create or replace function public.growth_citation_losses()
returns table (question text, cited_url text, checked_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  with latest as (
    select distinct on (question) question, cited, cited_url, checked_at
    from public.growth_citation_checks
    order by question, checked_at desc
  ),
  prev as (
    select distinct on (c.question) c.question, c.cited, c.cited_url
    from public.growth_citation_checks c
    join latest l on l.question = c.question
    where c.checked_at < l.checked_at
    order by c.question, c.checked_at desc
  )
  select l.question, p.cited_url, l.checked_at
  from latest l
  join prev p on p.question = l.question
  where p.cited and not l.cited;
$$;

create or replace function public.growth_riset_gate()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cfg jsonb := coalesce((select value from public.growth_settings where key = 'riset_gate'), '{}'::jsonb);
  v_min_weeks int := coalesce((v_cfg->>'min_gsc_weeks')::int, 4);
  v_min_clicks int := coalesce((v_cfg->>'min_clicks')::int, 1);
  v_min_arrivals int := coalesce((v_cfg->>'min_arrivals')::int, 1);
  v_weeks int;
  v_clicks int;
  v_arrivals int;
  v_from timestamptz := now() - interval '28 days';
begin
  select count(distinct week_start) into v_weeks from public.growth_gsc_rows;
  if v_weeks < v_min_weeks then
    return jsonb_build_object(
      'publish', false,
      'reason', 'waiting_for_search_console',
      'gsc_weeks', v_weeks,
      'min_gsc_weeks', v_min_weeks
    );
  end if;

  select coalesce(sum(clicks), 0) into v_clicks
  from public.growth_gsc_rows
  where week_start >= (public.growth_week_start(now()) - 28)
    and page like '%/riset/%';

  v_arrivals := coalesce((public.growth_scoreboard_window(v_from, now()) ->> 'riset_arrivals')::int, 0);

  if v_clicks >= v_min_clicks and v_arrivals >= v_min_arrivals then
    return jsonb_build_object(
      'publish', true,
      'reason', 'riset_earned_clicks_and_arrivals',
      'gsc_weeks', v_weeks,
      'clicks_4w', v_clicks,
      'arrivals_4w', v_arrivals
    );
  end if;

  return jsonb_build_object(
    'publish', false,
    'reason', 'riset_did_not_earn_batch',
    'gsc_weeks', v_weeks,
    'clicks_4w', v_clicks,
    'arrivals_4w', v_arrivals,
    'min_clicks', v_min_clicks,
    'min_arrivals', v_min_arrivals
  );
end;
$$;

create or replace function public.growth_claim_alert(p_key text, p_message text, p_hours int default 20)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sent timestamptz;
begin
  select sent_at into v_sent from public.growth_alerts where alert_key = p_key;
  if v_sent is not null and v_sent > now() - make_interval(hours => p_hours) then
    return false;
  end if;
  insert into public.growth_alerts (alert_key, sent_at, message)
  values (p_key, now(), left(p_message, 2000))
  on conflict (alert_key) do update
    set sent_at = excluded.sent_at, message = excluded.message;
  return true;
end;
$$;

create or replace function public.growth_opportunities()
returns table (query text, page text, impressions integer, clicks integer, "position" numeric)
language sql
stable
security definer
set search_path = public
as $$
  with latest as (
    select max(week_start) as week_start from public.growth_gsc_rows
  )
  select g.query, g.page, g.impressions, g.clicks, g.position
  from public.growth_gsc_rows g
  join latest l on l.week_start = g.week_start
  where g.query <> ''
    and g.impressions >= 20
    and g.position > 5
    and (
      g.page in ('https://larisid.com/', 'https://larisid.com')
      or g.query ~* 'datapinter|tokpee|shoptik|kalodata|alternatif|vs |terbaik'
    )
  order by g.impressions desc
  limit 30;
$$;

revoke all on function public.growth_record_job(text, boolean, text) from public;
revoke all on function public.growth_burst_visitors(timestamptz, timestamptz) from public;
revoke all on function public.growth_scoreboard(date) from public;
revoke all on function public.growth_scoreboard_window(timestamptz, timestamptz) from public;
revoke all on function public.growth_missed_jobs() from public;
revoke all on function public.growth_chatgpt_drop() from public;
revoke all on function public.growth_citation_losses() from public;
revoke all on function public.growth_riset_gate() from public;
revoke all on function public.growth_claim_alert(text, text, int) from public;
revoke all on function public.growth_opportunities() from public;

grant execute on function public.growth_record_job(text, boolean, text) to service_role;
grant execute on function public.growth_scoreboard(date) to service_role;
grant execute on function public.growth_scoreboard_window(timestamptz, timestamptz) to service_role;
grant execute on function public.growth_missed_jobs() to service_role;
grant execute on function public.growth_chatgpt_drop() to service_role;
grant execute on function public.growth_citation_losses() to service_role;
grant execute on function public.growth_riset_gate() to service_role;
grant execute on function public.growth_claim_alert(text, text, int) to service_role;
grant execute on function public.growth_opportunities() to service_role;
grant execute on function public.growth_burst_visitors(timestamptz, timestamptz) to service_role;

grant select, insert, update, delete on
  public.growth_job_runs,
  public.growth_expected_jobs,
  public.growth_alerts,
  public.growth_gsc_rows,
  public.growth_cf_rows,
  public.growth_citation_checks,
  public.growth_crawler_days,
  public.growth_settings
to service_role;
