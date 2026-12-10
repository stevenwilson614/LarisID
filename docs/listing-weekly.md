# Listing weekly snapshot + next-week forecast

Durable weekly numbers per listing (and a keyword rollup), published from the
same velocity estimator the product cards already use. Read this before changing
omset-on-cards, the Deep Dive trend forecast, or the post-scrape refresh order.

Canonical SQL: `~/shopee_scraper/listing_weekly.sql`.
Read surface: [supabase/migrations/20260813140000_listing_weekly.sql](../supabase/migrations/20260813140000_listing_weekly.sql).

`weekly_snapshots` froze on 2026-06-08. **Do not revive it.** `js/laris-app.js`
already says so. `backfill_snapshots.py` / `fix_snapshots.py` are leftover
tools; `sync_laris_data.sh` no longer writes that table.

## Apply (Contabo, once)

Git push is not enough. The functions live on the self-host DB, not the static hosts.

```bash
cd ~/shopee_scraper
git pull
ssh -i "${LARISID_SSH_KEY:-$HOME/.ssh/larisid_hetzner}" \
    -o ConnectTimeout=20 root@84.247.147.205 \
    "docker exec -i supabase-db psql -U postgres -v ON_ERROR_STOP=1" \
    < listing_weekly.sql
ssh -i "${LARISID_SSH_KEY:-$HOME/.ssh/larisid_hetzner}" \
    -o ConnectTimeout=20 root@84.247.147.205 \
    "docker exec -i supabase-db psql -U postgres -v ON_ERROR_STOP=1" \
    < velocity_model.sql   # peer_only_male / last2_male columns; needed before --fit
ssh -i "${LARISID_SSH_KEY:-$HOME/.ssh/larisid_hetzner}" \
    -o ConnectTimeout=20 root@84.247.147.205 \
    "docker exec -i supabase-db psql -U postgres -v ON_ERROR_STOP=1" \
    < product_daily_series.sql   # p_to clamp = current_date + 7 (forecast tail)
bash refresh_listing_weekly.sh   # this week + next + backfill + revise + matviews
```

Also apply once from this repo (adds `prior` + `revise_listing_weekly_measured`
and the one-time pre-first-scrape relabel):

```bash
bash scripts/apply-selfhost.sh supabase/migrations/20260909160000_listing_weekly_revise.sql
```

Do **not** use `supabase db push`. Live Postgres is Contabo (`api.larisid.com`).
See [self-host.md](./self-host.md). The LarisID file
`20260813140000_listing_weekly.sql` is the same read surface in this repo;
applying `listing_weekly.sql` over SSH is what the site uses.

The static JS ships via Contabo (`bash scripts/deploy-static.sh`). Until the SQL above
lands, Deep Dive charts fall back to the old last-2-weeks average (still labelled
perkiraan).

## One estimator, three windows

`product_velocity` / `velocity_at()` is the only source of units/day.

| Surface | Formula | Label |
|---|---|---|
| Card / listing-row omset/bulan | `price * v_hat(now) * 30` = `nowcast_omset_monthly`, fallback `est_omset_monthly` via `estOmsetBulan` + `omsetChipHtml` | terukur if `nowcast_method` is `latest`/`blend` with fresh obs; otherwise perkiraan |
| This week | `units_wk` = sum of 7 daily `velocity_at` evaluations (measured weeks: `v_latest * 7`) | `source=measured` → terukur; else perkiraan |
| Next week | same sum, one WIB week further | always perkiraan |

Public/SEO copy **leads with weekly updates and weekly omset** — not monthly
only. Card / listing-row still uses monthly (×30) as a scale figure. Weekly (×7)
is the trend grain (Deep Dive, Terlaris Minggu Ini, tren %), always shown with
its week label and terukur/perkiraan tag. Do not write that the catalog is
“diperbarui harian”. **Favorit Aku** is the exception: daily scrape, daily
insights, and omset on saved listings (see [favorit-aku.md](./favorit-aku.md)).
Do not invent a daily omset %.

Never present a raw two-snapshot delta as "minggu ini". Scrapes land 12–17 days
apart; the rate is span-normalised first. Same rule as
[terlaris-minggu.md](./terlaris-minggu.md).

## Snapshot grain

`listing_weekly` PK `(item_id, shop_id, week_start)` — `week_start` is the WIB
Monday. Columns include `units_wk`, `omset_wk`, `source`
(`measured` \| `nowcast` \| `forecast` \| `peer` \| `zero` \| `estimated` \|
`prior`), `confidence`, `peer_n`, and for measured weeks the audit pair
`delta_units` + `span_days`.

`source=measured` on a **past** week means every day of that week sits inside
an `estimation_method='exact'` `listing_deltas` interval — not only “a scrape
landed this WIB Monday”. `revise_listing_weekly_measured()` upgrades
peer/estimated/nowcast/forecast/prior rows to that label once a later scrape
covers them. It never rewrites an already-measured week, and never touches
`zero`.

`keyword_weekly` PK `(keyword, week_start)` is the sum over the keyword's
**distinct** `(item_id, shop_id)` set, so an ad slot and an organic slot of the
same listing are not double-counted. It is **not** `mv_keyword_weekly` (that
matview is only the Terlaris Minggu Ini badge). Cari Produk / Trending
Sekarang % does **not** read `listing_weekly` or the 3-scrape rate. It is
this WIB week versus the previous one on the same daily series as Tren
Produk (`listing_chart_wow`, see [peta-peluang.md](./peta-peluang.md)).
The current week is a velocity nowcast until a scrape covers it, and is
labeled perkiraan.

## Update path

```
listings push
  → refresh_listing_deltas catch-up (pending UTC days, not laptop today)
  → refresh_omset_estimates(day)
  → refresh_velocity (cohorts + products)
  → refresh_listing_weekly(day)     ← this file
  → backfill_listing_weekly_estimates(10)
  → revise_listing_weekly_measured(12)
  → refresh mv_listing_week_positions
  → refresh_breakout_matviews()   ← also rebuilds mv_listing_momentum from listings
  → 21:00 UTC: rebuild /data/dir-home.json (scripts/schedule-dir-home-snapshot.sh)
  → next morning: scrape-digest cron (03:00 UTC / 10:00 WIB) emails Deep Dive users
    if listing_deltas has a new measured scrape day
```

The Contabo clock for that chain is 19:00 UTC merge-ext-ingest, 19:05 merge-ext-detail, 19:15 refresh-breakout-matviews, 19:45 classify-market-index, 20:15 refresh-listing-weekly, 21:00 the dir-home file. That is 02:00–04:00 WIB. It used to run 23:00–01:00 WIB and lined up with the slowest page-load hour. `fulfill-scrape-requests` is 21:30 UTC and `prune-client-events` is 22:20 UTC, so neither starts inside a refresh. `tracker-change-notify` stays 02:30 UTC (09:30 WIB), after the chain has finished. `listing-delta-catchup` is still hourly at :15, so it starts in the same minute as the breakout refresh.

SSH/psql only (`refresh_listing_weekly.sh`). If any of those steps is skipped
the site goes stale — seen 2026-08-13, when Aug 10–13 listings had 0% omset
because the matview refresh did not run. Seen again 2026-09-06: scrapes landed
through 2026-09-02 but `listing_deltas` / `product_velocity` stopped at
2026-08-30 because Phase 4 ran only for laptop `date +%F` (WIB) and burst
lanes pushed without it. Fix: `refresh_deltas.sh` defaults to catch-up of
pending UTC days; Contabo `listing-delta-catchup` (hourly) calls
`refresh_listing_deltas_catchup_and_downstream()` so same-day scrapes become
measured rates without waiting for a laptop. Estimates stay only where there
is no scrape pair. Trending % was moved off this chain so it keeps working
if velocity lags. The `scrape-digest` job (see
`larisid-infra/cron/recreate_cron_jobs.sql`) no-ops until the measured
watermark advances; it does not invent daily deltas.

| Event | Current week | Next week | Past gap weeks |
|---|---|---|---|
| Scrape #1 (~92%, no history) | peer median × 7, `source=peer`, confidence low | same | weeks before first scrape: `prior` at the peer rate |
| Scrape #2+ (delta lands this WIB week) | overwrite to `measured`: `v_latest * 7`, store delta + span | recompute `forecast` | fully-covered Mondays upgraded by `revise_listing_weekly_measured` to `measured` (exact) or re-rated `estimated` (non-exact). Already-`measured` and `zero` stay put. Partial weeks left alone. |
| No scrape | `nowcast`, decaying toward (category, scale-band) peers | `forecast`, same decay | unchanged unless a later delta now covers them |
| Lifetime sold = 0 | `zero` (0 units, never a peer prior) | `zero` | `zero` |

Never `total_sold / 6` on 10k+ buckets. Never rewrite a measured week into a
forecast. On a day with no scrape, still run `refresh_listing_weekly.sh` so the
closed-form decay (`W(t') = W(t)·exp(−Δ/τ)`) revises this week and next week.

## Honesty

- `source=measured` → **terukur**, solid line, plain number.
- `nowcast` / `forecast` / `peer` / `estimated` / `prior` → **perkiraan**, dashed/dimmed, with confidence.
  `estimated` is a backfilled missed week (`backfill_listing_weekly_estimates`), or a
  week fully covered by a non-exact delta. `prior` is a week that ended before
  this listing was first scraped (peer rate — not a claim about this product).
  Both are used by [Peta Peluang](./peta-peluang.md) Jejak Waktu so every WIB
  Monday has a row; `js/peta-peluang.js` `REAL_SRC` excludes `prior`, so those
  weeks draw faded and cannot claim a trend.
  A week with no scrape shows a labelled estimate — never "0 terjual", and never
  an unlabelled number.
- UI sequence outside Deep Dive Tren: last 6 WIB weeks through today (this week = nowcast, perkiraan
  unless `source=measured`) → next week (forecast, perkiraan). Chart labels
  are week starts (`10 Agu`), not calendar months (`Agu 26`).
  Deep Dive Tren Produk uses the day presets below.
- A flat positive omset line is reshaped in `js/omset-week-shape.js` (and the
  same SQL helpers behind the directory % and the Excel weeks). Two or more
  weeks with the same positive omset take this listing's own earlier shape
  when those weeks actually moved. A one-scrape line, or any line that never
  moved, takes the catalog pattern: median |week-to-week| **0.3743** on
  measured pairs (2026-10-21, 607,977 pairs), laid on the last-4-week median
  shape so the recent week is a bit higher and the peak-to-peak is that
  0.3743. The stretch total does not change. A week whose number moved stays
  perkiraan. A series that already changes week to week is left alone. A real
  zero stays zero. The directory % uses these same weeks, including days
  filled after the last scrape. A carried-forward rate can be about 0% and is
  still shown. perkiraan when any day in the pair is not measured, or the
  reshape moved either week. Trending Sekarang still requires previous omset
  of at least Rp 50.000 plus the unit floors. The cell shows the percent
  under that floor.
- Deep Dive Tren Produk (`#ddr-trend-canvas` in `js/gpt-app.js`) plots weekly
  omset on WIB Mondays. The card has **30 / 60 / 90 / Minta lebih**. Default
  is 30 hari. Minta lebih is 180 hari and logs `ddr_tren_minta_lebih`
  (`item_id`, `shop_id`, `window`) — a demand signal, not a waitlist.
  The cut keeps Mondays whose week-start falls in `[today − N days, this Monday]`,
  then one dashed next-Monday point. Axis labels stay week starts (`10 Agu`),
  not calendar months. Missing Mondays inside the window are filled from
  `product_daily_series` (this chart includes `prior` days) or the nearest
  known week, then `omset-week-shape.js`, and drawn on the solid line. Do not
  put a “data kurang” or perkiraan caption on the range control. The dashed
  tail is still the next week only. Top 10 Toko uses the same N. Fetch is
  ~190 days so switching presets does not refetch. `listing_weekly` /
  `keyword_weekly` is **next week only** — overlaying it onto this week mixed
  two estimators and caused a spike. Partial this week is scaled `7/days`.
  Card / row omset stays monthly (`×30`). Favorit Aku does not use these
  presets and still skips `prior`.
- A listing with no real second scrape does not draw that own line. A real
  second scrape is a `listing_weekly` row with `source=measured` and
  `span_days >= 2` (a same-day extension double hit is not one). Tren Produk
  then calls `peer_trend_for`. The RPC still returns the recent cohort weeks.
  The chart stretches that shape across the selected 30/60/90/180 window
  (nearest week, then `omset-week-shape.js`) and draws it on the same solid
  line as an own series — no “not enough data” footnote. The shape is
  the median measured weekly omset of the same category and sold scale-band
  (reviews pick the band only when lifetime sold is missing; a thin category
  falls back to **band-all** — every category in that sold band, not blank
  category only). The newest cohort week is scaled to `price × v_peer × 7`,
  this Monday is that same level, and weeks with too few measured peers are a
  gap that the window fill closes. Next week is that peer rate, still dashed.
  After that, both the cohort and level paths run `shape_flat_week_totals`
  (client: `omset-week-shape.js`) so the peer line is **never** identical week
  to week. Top 10 Toko stays off until the listing has its own weeks. This
  does not change card omset or `source=measured`.
- Favorit Aku **list** chart is the last 13 non-empty WIB Mondays (~3 months)
  from the same `product_daily_series` weekly bucket as Deep Dive Tren produk
  (omset + units, dual Y-axis, solid lines, week-start labels). Do **not**
  plot `listing_weekly` on this chart — that estimator does not match Deep
  Dive. `listing_weekly` stays only for harga-change update lines. No
  next-week forecast tail. Headlines (omset / %) are this week vs last from
  the same product series. `product_daily_series` /
  `keyword_daily_series` / `store_daily_series` clamp `p_to` at
  `current_date + 7` so this week can keep its forecast remainder and the
  store tab can fill next week when there is no `store_weekly` table.

## What not to do

- Do not revive `weekly_snapshots`.
- Do not bring back `price * delta * 4` on cards (`js/laris-app.js` `_dscOmset`).
- Do not roll Deep Dive tren charts into calendar months (`Agu 26` was month+year).
- Do not scale weekly forecast points `×30/7` on the tren graph — that grain is weekly.
- Do not forecast keyword weeks from a keyword-level peer cohort — there isn't
  one; sum the listing rows.
