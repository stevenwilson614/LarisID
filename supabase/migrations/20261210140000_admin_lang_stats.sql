-- Read-only admin counts for the interface language switcher.
-- No new table: lang_shown and lang_switch already land in client_events.
-- A person is one browser (visitor_id). "Given" is the first visit whose
-- language came from the country rule. A later manual choice does not
-- change that first row.

create index if not exists client_events_lang_visitor_idx
  on public.client_events (visitor_id, created_at)
  where event in ('lang_shown', 'lang_switch');

create or replace function public.admin_lang_stats()
returns json
language plpgsql
stable
security definer
set search_path = public
set statement_timeout to '30s'
as $$
declare
  v_result json;
begin
  if not public.is_platform_admin() then
    return '{}'::json;
  end if;

  with shown as (
    select distinct on (visitor_id)
      visitor_id,
      props->>'lang' as lang,
      props->>'source' as source
    from public.client_events
    where event = 'lang_shown'
      and props->>'lang' in ('id', 'en', 'zh')
    order by visitor_id, created_at asc
  ),
  latest as (
    select distinct on (visitor_id)
      visitor_id,
      props->>'lang' as lang,
      user_id
    from public.client_events
    where event = 'lang_shown'
      and props->>'lang' in ('id', 'en', 'zh')
    order by visitor_id, created_at desc
  ),
  switched as (
    select distinct on (visitor_id)
      visitor_id,
      props->>'to' as to_lang
    from public.client_events
    where event = 'lang_switch'
      and props->>'to' in ('id', 'en', 'zh')
    order by visitor_id, created_at desc
  ),
  days as (
    select visitor_id, count(distinct view_day)::int as n
    from public.client_events
    where event = 'lang_shown'
    group by visitor_id
  ),
  langs as (
    select unnest(array['id','en','zh']) as lang
  )
  select coalesce(json_object_agg(langs.lang, json_build_object(
    'given', (
      select count(*) from shown s
      where s.lang = langs.lang and s.source = 'country'
    ),
    'kept', (
      select count(*) from shown s
      where s.lang = langs.lang and s.source = 'country'
        and not exists (select 1 from switched w where w.visitor_id = s.visitor_id)
    ),
    'switched', (
      select count(*) from shown s
      join switched w on w.visitor_id = s.visitor_id
      where s.lang = langs.lang and s.source = 'country'
        and w.to_lang is distinct from s.lang
    ),
    'switched_to', (
      select coalesce(json_object_agg(to_lang, cnt), '{}'::json)
      from (
        select w.to_lang, count(*)::int as cnt
        from shown s
        join switched w on w.visitor_id = s.visitor_id
        where s.lang = langs.lang and s.source = 'country'
          and w.to_lang is distinct from s.lang
        group by w.to_lang
      ) t
    ),
    'using', (
      select count(*) from latest l where l.lang = langs.lang
    ),
    'using_accounts', (
      select count(distinct l.user_id) from latest l
      where l.lang = langs.lang and l.user_id is not null
    ),
    'returned', (
      select count(*) from latest l
      join days d on d.visitor_id = l.visitor_id
      where l.lang = langs.lang and d.n > 1
    )
  )), '{}'::json)
  into v_result
  from langs;

  return json_build_object('langs', v_result);
end;
$$;

comment on function public.admin_lang_stats() is
  'Admin only. Per interface language: given by country, kept, switched (and to which), using now, signed-in accounts, returned on a later day. One person = one visitor_id.';

revoke all on function public.admin_lang_stats() from public, anon;
grant execute on function public.admin_lang_stats() to authenticated;
