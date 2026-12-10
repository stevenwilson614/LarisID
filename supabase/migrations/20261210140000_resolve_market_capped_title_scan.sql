-- Cap the resolve_market title lift.
--
-- The title lift grouped every listings_deduped row whose title contained the
-- token. A short token (usus, dapur) walked the corpus for 7–28s on 10 Dec
-- 2026, and `exception when others` swallowed the function's 5s
-- statement_timeout, so the client saw a stalled RPC and ran the old matcher
-- for up to a minute.
--
-- The lift still reads titles (that is how "geprek" reaches sambal and box),
-- but only the first 400 rows of the trigram index
-- (listings_deduped_pname_trgm_idx). Measured after the cap: usus 0.9s,
-- geprek 0.02s, wine 0.07s, dapur 0.3s. A 2s statement_timeout inside the
-- function leaked into later statements and canceled unrelated searches, so
-- the cap is the only guard.

create or replace function public.resolve_market(
  p_q text,
  p_city text default 'ALL',
  p_limit int default 12
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
set statement_timeout = '5000ms'
as $$
declare
  v_norm text;
  v_phrase text;
  v_corrected text;
  v_tok text;
  v_fix text;
  v_raw text[] := '{}';
  v_toks text[] := '{}';
  v_product text[] := '{}';
  v_brand text;
  v_brand_src text;
  v_brand_missing boolean := false;
  v_stop text[] := array[
    'cari','carikan','tolong','coba','tunjukkan','tampilkan','produk','barang','buat','untuk',
    'dijual','jual','jualan','yang','dong','aku','saya','mau','bisa','lagi','dan','apa','the',
    'terlaris','laris','trending','bagus','laku','how','about','what','show','me','find',
    'looking','for','any','some','please','with','and','or','ini','itu','dari','ke','di'
  ];
  v_filler text[] := array[
    'murah','original','import','kekinian','official','premium','ori',
    'asli','branded','new','hot','sale','cod','ready','stock','size','ukuran','warna','motif',
    'resmi','kw','super','best','seller','termurah'
  ];
  v_limit int := least(greatest(coalesce(p_limit, 12), 1), 24);
  v_city text := coalesce(nullif(btrim(p_city), ''), 'ALL');
  v_tier text := 'none';
  v_conf numeric := 0.1;
  v_chooser boolean := false;
  v_rare text;
  v_rare_df int := 1000000;
  v_df int;
  v_generic boolean;
  v_all_hit boolean;
  v_n int;
  v_markets jsonb := '[]'::jsonb;
  v_corrections jsonb := '[]'::jsonb;
  v_re text;
  v_head text[] := array[
    'ayam','ikan','daging','beras','air','kain','plastik','kertas','set','mini','jumbo',
    'wanita','pria','anak','bayi','original','import'
  ];
  v_hits text[] := '{}';
begin
  v_norm := btrim(regexp_replace(regexp_replace(lower(coalesce(p_q, '')), '[^a-z0-9 ]', ' ', 'g'), '\s+', ' ', 'g'));
  if length(v_norm) < 2 then
    return jsonb_build_object('tier','none','confidence',0,'query_norm',v_norm,'corrected_query',v_norm,
      'corrections','[]'::jsonb,'brand',null,'brand_missing',false,'chooser',false,'markets','[]'::jsonb);
  end if;

  select canonical into v_phrase
    from public.market_aliases
   where alias = v_norm and kind in ('phrase', 'synonym')
   limit 1;

  for v_tok in select w from regexp_split_to_table(v_norm, ' ') w loop
    if v_tok = any(v_stop) or length(v_tok) < 2 then continue; end if;
    if exists (
      select 1 from public.market_brand_names b
       where b.brand = v_tok or v_tok = any(b.aliases)
    ) then
      select b.brand into v_fix
        from public.market_brand_names b
       where b.brand = v_tok or v_tok = any(b.aliases)
       limit 1;
    else
      v_fix := public._market_correct_token(v_tok);
    end if;
    v_raw := v_raw || v_tok;
    v_toks := v_toks || v_fix;
    if v_fix is distinct from v_tok then
      v_corrections := v_corrections || jsonb_build_array(jsonb_build_object('from', v_tok, 'to', v_fix));
    end if;
  end loop;

  if v_phrase is not null then
    -- Search the canonical phrase (cross stitch → kristik), not the English tokens.
    v_toks := '{}';
    v_corrected := v_phrase;
    for v_tok in select w from regexp_split_to_table(v_phrase, ' ') w loop
      if length(v_tok) >= 2 and v_tok <> all(v_stop) then
        v_toks := v_toks || v_tok;
      end if;
    end loop;
  else
    v_corrected := array_to_string(v_toks, ' ');
    if v_corrected = '' then v_corrected := v_norm; end if;
  end if;

  -- Brand: a seeded/PDP brand token, or an unknown token sitting next to a real product word.
  foreach v_tok in array v_toks loop
    select b.brand into v_brand_src
      from public.market_brand_names b
     where b.brand = v_tok or v_tok = any(b.aliases)
     limit 1;
    if v_brand_src is not null then
      v_brand := v_brand_src;
      exit;
    end if;
  end loop;

  if v_brand is null then
    select b.brand into v_brand
      from public.market_brand_names b
     where b.brand in (v_norm, v_corrected)
        or v_norm = any(b.aliases)
        or v_corrected = any(b.aliases)
     limit 1;
  end if;

  if v_brand is null and cardinality(v_toks) >= 2 then
    -- Brand-first ("sorel boots"): the first token is unknown and a later token
    -- is a real product word. A trailing unknown word ("perlengkapan mendaki")
    -- is a product phrase, not a brand.
    v_tok := v_toks[1];
    if length(v_tok) >= 5
       and v_tok <> all(v_filler)
       and not exists (select 1 from public.market_vocab v where v.token = v_tok)
       and exists (
         select 1 from unnest(v_toks[2:cardinality(v_toks)]) u(t)
          where exists (select 1 from public.market_vocab v where v.token = t)
       ) then
      v_brand := v_tok;
    end if;
  end if;

  if v_brand is not null then
    v_brand_missing := not exists (
      select 1 from public.market_brands mb where mb.brand = v_brand
    );
  end if;

  foreach v_tok in array v_toks loop
    if v_tok = any(v_filler) then continue; end if;
    if v_brand is not null and (v_tok = v_brand or exists (
      select 1 from public.market_brand_names b
       where b.brand = v_brand and (v_tok = b.brand or v_tok = any(b.aliases))
    )) then continue; end if;
    if not (v_tok = any(v_product)) then
      v_product := v_product || v_tok;
    end if;
  end loop;

  -- Rarest product token. A lone generic noun (ayam, sandal) must not crown a market.
  foreach v_tok in array v_product loop
    select df into v_df from public.market_vocab where token = v_tok;
    v_df := coalesce(v_df, 0);
    if v_df < v_rare_df then
      v_rare_df := v_df;
      v_rare := v_tok;
    end if;
  end loop;
  v_generic := v_rare is not null and v_rare = any(v_head);

  if exists (
    select 1 from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname like 'pg_temp%' and c.relname = '_rm'
  ) then
    drop table pg_temp._rm;
  end if;
  create temp table _rm on commit drop as
  select mi.keyword, mi.kind, mi.parent_keyword, mi.n_listings, mi.omset_top15,
         0::numeric as score, false as exact_hit
    from public.market_index mi
   where false;

  -- Exact keyword or phrase bridge.
  insert into _rm (keyword, kind, parent_keyword, n_listings, omset_top15, score, exact_hit)
  select mi.keyword, mi.kind, mi.parent_keyword, mi.n_listings, mi.omset_top15, 100, true
    from public.market_index mi
   where mi.keyword in (v_norm, v_corrected)
      or v_norm = any(mi.aliases)
      or v_corrected = any(mi.aliases)
      or (v_phrase is not null and mi.keyword = v_phrase);

  -- Strong: every product token is a whole word of the keyword.
  if cardinality(v_product) >= 1 then
    insert into _rm (keyword, kind, parent_keyword, n_listings, omset_top15, score, exact_hit)
    select mi.keyword, mi.kind, mi.parent_keyword, mi.n_listings, mi.omset_top15,
           70 + least(coalesce(mi.n_listings, 0), 400) / 80.0, false
      from public.market_index mi
     where not exists (
             select 1 from unnest(v_product) u(t)
              where not public._market_token_hit(mi.tokens, t)
           )
       and mi.keyword not in (select keyword from _rm);
  end if;

  select count(*) into v_n from _rm where exact_hit;
  if v_n > 0 and (v_brand is null or exists (select 1 from _rm where exact_hit and kind = 'product'))
     and cardinality(v_product) >= 1 then
    v_tier := 'exact';
    v_conf := 0.95;
  elsif (select count(*) from _rm where not exact_hit) > 0
        and cardinality(v_product) >= 1
        and (cardinality(v_product) >= 2 or not v_generic or v_brand is null) then
    -- A single very common noun still matches, but as a chooser, not a confident exact.
    v_tier := 'strong';
    v_conf := case when cardinality(v_product) >= 2 then 0.82 else 0.7 end;
  end if;

  -- Brand tier wins when a brand was named and we did not land on an exact product keyword.
  if v_brand is not null and v_tier is distinct from 'exact' then
    delete from _rm where true;
    insert into _rm (keyword, kind, parent_keyword, n_listings, omset_top15, score, exact_hit)
    select mi.keyword, mi.kind, mi.parent_keyword, mi.n_listings, mi.omset_top15,
           mb.n_titles
             + case
                 when mi.keyword = v_brand
                   or v_brand = any(mi.aliases)
                   or exists (
                     select 1 from public.market_brand_names b
                      where b.brand = v_brand and mi.keyword = any(b.aliases)
                   ) then 5000
                 else 0
               end
             + case when public._market_token_hit(mi.tokens, v_brand) then 2000 else 0 end
             + case when cardinality(v_product) = 0 then 0
                    when not exists (
                      select 1 from unnest(v_product) u(t)
                       where not public._market_token_hit(mi.tokens, t)
                    ) then 400 else 0 end,
           false
      from public.market_brands mb
      join public.market_index mi on mi.keyword = mb.keyword
     where mb.brand = v_brand
       and mi.kind in ('product', 'brand', 'unknown')
     order by 6 desc
     limit v_limit;

    if not exists (select 1 from _rm) and cardinality(v_product) >= 1 then
      -- Brand has no titles (Sorel). Show the product-noun markets, not a substring accident.
      insert into _rm (keyword, kind, parent_keyword, n_listings, omset_top15, score, exact_hit)
      select mi.keyword, mi.kind, mi.parent_keyword, mi.n_listings, mi.omset_top15,
             50 + least(coalesce(mi.omset_top15, 0), 1000000000) / 100000000.0, false
        from public.market_index mi
       where mi.kind = 'product'
         and not exists (
           select 1 from unnest(v_product) u(t)
            where not public._market_token_hit(mi.tokens, t)
         )
       order by mi.omset_top15 desc nulls last
       limit v_limit;
    end if;

    if exists (select 1 from _rm) then
      v_tier := 'brand';
      v_conf := case when v_brand_missing then 0.55 else 0.78 end;
    end if;
  end if;

  -- Nearby: some real product tokens hit a market and some did not (hijab dinas
  -- → hijab). A hit that is only a head noun (ayam) does not count — that is how
  -- "ayam grepuk" became cat food. Those fall through to a title lift of the
  -- distinctive token (geprek → sambal kemasan).
  if v_tier = 'none' and cardinality(v_product) >= 1 then
    select coalesce(array_agg(t), '{}') into v_hits
      from unnest(v_product) t
     where t <> all(v_head)
       and exists (
         select 1 from public.market_index mi
          where mi.kind in ('product', 'unknown')
            and public._market_token_hit(mi.tokens, t)
       );
    if cardinality(v_hits) >= 1
       and cardinality(v_hits) < cardinality(v_product)
       and not exists (
         select 1 from unnest(v_product) m(t)
          where t <> all(v_hits)
            and length(t) >= 5
            and coalesce((select df from public.market_vocab v where v.token = t), 0) < 500
       ) then
      insert into _rm (keyword, kind, parent_keyword, n_listings, omset_top15, score, exact_hit)
      select mi.keyword, mi.kind, mi.parent_keyword, mi.n_listings, mi.omset_top15,
             30 + least(coalesce(mi.omset_top15, 0), 1000000000) / 100000000.0, false
        from public.market_index mi
       where mi.kind in ('product', 'unknown')
         and not exists (
           select 1 from unnest(v_hits) u(t)
            where not public._market_token_hit(mi.tokens, t)
         )
       order by mi.omset_top15 desc nulls last
       limit v_limit;
      if exists (select 1 from _rm) then
        v_tier := 'nearby';
        v_conf := 0.35;
      end if;
    end if;
  end if;

  -- Anchor for title scans: the distinctive token, never a head noun like "ayam".
  if v_tier = 'none' then
    select t into v_rare
      from unnest(v_product) t
     where t <> all(v_head) and length(t) >= 4
     order by coalesce((select df from public.market_vocab v where v.token = t), 0), length(t) desc
     limit 1;
    select coalesce(df, 0) into v_rare_df from public.market_vocab where token = v_rare;
    v_rare_df := coalesce(v_rare_df, 0);
  end if;

  -- Every product token in one title (aksesoris + motor) before a one-word lift.
  -- The inner limit keeps this on the trigram index. Grouping the whole match
  -- set is what made a short token take half a minute.
  if v_tier = 'none' and cardinality(v_product) >= 2 and v_rare is not null then
    begin
      insert into _rm (keyword, kind, parent_keyword, n_listings, omset_top15, score, exact_hit)
      select mi.keyword, mi.kind, mi.parent_keyword, mi.n_listings, mi.omset_top15, s.n, false
        from (
          select d.keyword, count(*)::numeric as n
            from (
              select s.keyword
                from (
                  select d.keyword, d.product_name
                    from public.listings_deduped d
                   where d.product_name ilike '%' || v_rare || '%'
                     and not d.is_offtopic
                     and d.total_sold > 0
                   limit 400
                ) s
               where not exists (
                 select 1 from unnest(v_product) u(t)
                  where length(t) >= 3
                    and s.product_name !~* public._market_word_re(t)
                    and s.keyword !~* public._market_word_re(t)
               )
            ) d
           group by d.keyword
           order by count(*) desc
           limit 8
        ) s
        join public.market_index mi on mi.keyword = s.keyword
       where mi.kind in ('product', 'unknown');
    exception when others then
      null;
    end;
    if exists (select 1 from _rm where not exact_hit) then
      v_tier := 'title';
      v_conf := 0.6;
    end if;
  end if;

  -- One-word title lift only when the words never appear together. Never scan
  -- on "ayam". Same 400-row cap as the multi-word lift.
  if v_tier = 'none' and v_rare is not null and v_rare <> all(v_head) and v_rare_df < 1200 then
    v_re := public._market_word_re(v_rare);
    begin
      insert into _rm (keyword, kind, parent_keyword, n_listings, omset_top15, score, exact_hit)
      select mi.keyword, mi.kind, mi.parent_keyword, mi.n_listings, mi.omset_top15, s.n, false
        from (
          select d.keyword, count(*)::numeric as n
            from (
              select s.keyword
                from (
                  select d.keyword, d.product_name
                    from public.listings_deduped d
                   where d.product_name ilike '%' || v_rare || '%'
                     and not d.is_offtopic
                     and d.total_sold > 0
                   limit 400
                ) s
               where s.product_name ~* v_re
            ) d
           group by d.keyword
           order by count(*) desc
           limit 8
        ) s
        join public.market_index mi on mi.keyword = s.keyword
       where mi.kind in ('product', 'unknown')
         and mi.keyword !~* '\mbooth\M';
    exception when others then
      null;
    end;
    if exists (select 1 from _rm where not exact_hit) then
      v_tier := 'nearby';
      v_conf := 0.35;
    end if;
  end if;

  -- Sense rules (wine vs celana wine, olive oil vs oli motor).
  delete from _rm r
   using public.search_sense_rules s
   where v_norm ~* s.query_re
     and r.keyword ~* s.drop_re
     and (s.keep_re is null or r.keyword !~* s.keep_re);

  if v_tier in ('exact', 'strong') and (select count(*) from _rm) >= 2
     and not exists (select 1 from _rm where keyword = v_norm or keyword = v_corrected) then
    v_chooser := true;
  end if;
  if v_tier = 'strong' and cardinality(v_product) = 1 and (select count(*) from _rm) >= 2 then
    v_chooser := true;
  end if;

  -- Exact keyword (gelang manik) keeps a few siblings that share the rare token
  -- (kalung manik) without becoming a chooser. Head nouns do not pull siblings.
  if v_tier = 'exact' and v_rare is not null and v_rare <> all(v_head)
     and cardinality(v_product) <= 2
     and (select count(*) from _rm) < 5 then
    insert into _rm (keyword, kind, parent_keyword, n_listings, omset_top15, score, exact_hit)
    select mi.keyword, mi.kind, mi.parent_keyword, mi.n_listings, mi.omset_top15, 10, false
      from public.market_index mi
     where mi.kind = 'product'
       and public._market_token_hit(mi.tokens, v_rare)
       and mi.keyword not in (select keyword from _rm)
     order by mi.omset_top15 desc nulls last
     limit 4;
  end if;

  -- Siblings are inserted after the first sense pass, so run it again.
  -- "botol minyak" was pulling "sabun cuci botol bayi" through the shared token.
  delete from _rm r
   using public.search_sense_rules s
   where v_norm ~* s.query_re
     and r.keyword ~* s.drop_re
     and (s.keep_re is null or r.keyword !~* s.keep_re);

  -- Fresh: scraped in the last two days, not yet a market row. Checked after the
  -- index match so an established keyword never looks "just measured".
  if v_tier = 'none' and exists (
    select 1 from public.scrape_keywords sk
     where sk.keyword in (v_norm, v_corrected)
       and sk.last_success_at > now() - interval '48 hours'
  ) and not exists (
    select 1 from public.product_types_v p
     where p.keyword in (v_norm, v_corrected) and p.city = 'ALL' and p.n_listings >= 3
  ) then
    v_tier := 'fresh';
    v_conf := 0.7;
    insert into _rm (keyword, kind, parent_keyword, n_listings, omset_top15, score, exact_hit)
    select sk.keyword, 'product', null, sk.last_listings, null, 1, true
      from public.scrape_keywords sk
     where sk.keyword in (v_norm, v_corrected)
     limit 1;
  end if;

  if not exists (select 1 from _rm) then
    v_tier := 'none';
    v_conf := 0.1;
  end if;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'keyword', keyword,
             'kind', kind,
             'parent', parent_keyword,
             'score', score,
             'n_listings', n_listings,
             'omset_top15', omset_top15
           )
           order by score desc, omset_top15 desc nulls last
         ), '[]'::jsonb)
    into v_markets
    from (
      select keyword, kind, parent_keyword, n_listings, omset_top15, score
        from (
          select distinct on (keyword)
                 keyword, kind, parent_keyword, n_listings, omset_top15, score
            from _rm
           order by keyword, score desc
        ) deduped
       order by score desc, omset_top15 desc nulls last
       limit v_limit
    ) d;

  return jsonb_build_object(
    'tier', v_tier,
    'confidence', v_conf,
    'query_norm', v_norm,
    'corrected_query', v_corrected,
    'corrections', v_corrections,
    'brand', v_brand,
    'brand_missing', v_brand_missing,
    'chooser', v_chooser,
    'markets', v_markets
  );
end $$;


revoke all on function public.resolve_market(text, text, int) from public;
grant execute on function public.resolve_market(text, text, int) to anon, authenticated;

insert into public.search_sense_rules (id, query_re, drop_re, keep_re) values
  ('botol_minyak', '(^| )botol minyak( |$)', '(sabun|steril|kecap)', '(minyak)')
on conflict (id) do nothing;

comment on function public.resolve_market(text, text, int) is
  'Spell-correct and tier a product search. exact/strong/brand/nearby/title/fresh/none. '
  'nearby confidence is capped under 0.4. Title lifts sample at most 400 listing rows.';
