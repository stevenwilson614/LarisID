# Agent instructions (LarisID)

Before making product, copy, pricing, or policy changes, read **[MISSION.md](./MISSION.md)** and treat it as binding.

If a task would violate LarisID’s non-negotiables (access for all, honesty, no exploitation, philanthropic intent), **stop and flag it** instead of implementing it.

For UI and marketing copy, follow **[docs/BRAND_V2_PHOENIX.md](./docs/BRAND_V2_PHOENIX.md)** (logo lockups, four color schemes, paint text, voice).

The app and the public pages `/harga/`, `/cara-kerja/`, `/perbandingan/`, and `/privacy/` can show English or Simplified Chinese. Indonesian stays the source language. Before adding or changing a sentence a visitor can see, read **[docs/i18n.md](./docs/i18n.md)** and add the same Indonesian sentence to both `js/i18n/en.json` and `js/i18n/zh.json`. Do not add `/en/` or `/zh/` addresses, and do not change page titles for search.

Laris AI modes, thinking, follow-ups, and data-vs-web rules: **[docs/ask-laris.md](./docs/ask-laris.md)**.

## Dashboard SPA: onboarding & journey funnel

The logged-in product UI lives in **`index.html` + `js/gpt-app.js`** (not Astro routes, not `laris-app.js`). Before changing first-login flow, Cari Produk / Deep Dive, Beranda, nav gating, or return-loop copy:

1. Read **[docs/journey-funnel.md](./docs/journey-funnel.md)** — live `state.onboarding` steps, `#home-finder`, `#prefs-drawer`, Favorit Aku nudge, `user_journey_stats`.
2. Run through **[docs/journey-funnel-test.md](./docs/journey-funnel-test.md)** for regressions.
3. Apply related migrations **on Contabo** with `bash scripts/apply-selfhost.sh supabase/migrations/…` — see [docs/self-host.md](./docs/self-host.md). Never `supabase db push --linked`.

**Do not** reintroduce a blocking popup for onboarding. **Do not** fabricate price/sales deltas in return strips. Leaders and platform admins bypass journey gating.

Komunitas (ex-Ajukan Fitur) is a logged-in peer board: Diskusi default, Usulan Fitur second. Before changing tabs, unanswered sort, or “Tanya seller lain”, read **[docs/komunitas-board.md](./docs/komunitas-board.md)**. Do not auto-post as a user. Do not pay or quota-gate Deep Dives for replies. Beranda no longer shows a `#home-komunitas` strip.

**Belajar** (`#btn-belajar`, `#view-belajar`, `js/gpt-belajar.js`) is the free seller course: cari produk → sumber produk → pilih tempat jual → pantau. The tab and page are public (book icon, label Belajar). Edukasi is folded in: a mentor banner on that page, not a second tab or auto popup. Before changing lessons, the store-owner skip, verify keys, the mentor banner, visit / Mulai tracking, or the Rp 3 juta omset milestone, read **[docs/belajar-course.md](./docs/belajar-course.md)**. Do not paywall it. Do not mark a step done unless the user did it or the verify signal is real. Lessons stay sequential — do not let someone open a later step while an earlier applicable lesson is unfinished. The 3 juta mark is gross perkiraan omset from Shopee listings we already have, not profit and not a self-reported number.

Cari Produk search goes through `resolve_market` (spell-correct, brand, an honest miss). See **[docs/search-resolver.md](./docs/search-resolver.md)**. `?resolver=legacy` keeps the old matcher until 2026-11-09. Do not delete that fallback before then.

Cari Produk defaults to **Tabel** (listing-row spreadsheet: photo, harga, omset, unit, review, usia). **Kartu** is the Shopee-style photo grid (harga, omset/bulan, weekly % vs the previous scrape window). **Trending Sekarang** (top 3 by weekly omset %) sits above Urutkan. Keyword chips filter both. Do not remount the Peta Peluang scatter on `#dir-trending-now` or chat `.trend-host` — `peta_batch` still feeds `_petaTrend` via `PetaPeluang.hydrateTrends`. Card/row chrome: bandingkan checkbox, one % with arrow, Favorit bookmark (`trackProductFavorite` → `user_tracked_products`); cards open Deep Dive on click, table chevron does the same. Deep Dive is **PRODUK-only**; keyword-grain entries (`#home-first-dd`, Langkah, terlaris minggu) open that keyword's top listing. Favorit Aku is product-grain — see **[docs/favorit-aku.md](./docs/favorit-aku.md)**. **Bandingkan Pasar** is retired from Cari Produk and lives only in the chat `handleBandingkanIntent` path — see **[docs/pasar-compare.md](./docs/pasar-compare.md)**. Before changing Skor Mudah Masuk weights (still used by that chat board), read that doc. Never add a hard filter on that score. Also **[docs/peta-peluang.md](./docs/peta-peluang.md)** and **[docs/pasar-compare.md](./docs/pasar-compare.md)**.

## LMS

**Product name:** LMS (entry [https://larisid.com/lms/](https://larisid.com/lms/)). Formerly Anton’s app / Anton’s school / Obrolan Marketing — use **LMS** in docs and agent talk. Cursor home: **[`.cursor/lms/`](./.cursor/lms/README.md)**.

- **Landing / signup:** `/lms/` — Contabo marketing + auth in `lms/`
- **Live class UI:** left-rail app at `/s/{slug}/` — source `obrolan.marketing/`, disk state via Contabo `anton-school` (legacy path/service names only)
- After Contabo login, send users into that left-rail app. Do not use the Contabo “Kelas / Edit kurikulum” shell as the class UI.

Before changing either surface, read **[docs/lms.md](./docs/lms.md)** (and [`.cursor/lms/AGENTS.md`](./.cursor/lms/AGENTS.md)). Do not reintroduce invite-code raw file URLs (`?k=` on media) as a public share pattern.

## LarisExpor (`pasar=expor`)

Logged-in export mode is the **same SPA**, Amazon US listings, not a second app. Before changing Amazon omset, LOOKUP, or Deep Dive lite, read **[docs/expor-app.md](./docs/expor-app.md)**. Do not mix Amazon rows into Shopee Cari Produk. Omset is always perkiraan (`price × bought_past_month`). Never invent BSR / Jungle Scout unit models. `terlaris_minggu` stays off until snapshot history exists. The LarisID side tab and sidebar market switchers (“LarisExpor” / “LarisID Shopee”) are **hidden for now** — do not put them back unless asked.

## "Terlaris Minggu Ini" badge

Before changing badge thresholds, the weekly measurement window, the growth-percentage definition, or the `terlaris_minggu` composer intent, read **[docs/terlaris-minggu.md](./docs/terlaris-minggu.md)**.

Our scrapes land **12-17 days apart**, not weekly. Weekly units are span-normalised to a 7-day rate in `mv_keyword_weekly`; never present a raw two-snapshot delta as "minggu ini". Re-tune with `node scripts/weekly-badge-calibrate.mjs` (read-only) and record the change in that doc.

## Weekly snapshot + next-week forecast

Before changing card omset, Deep Dive trend forecasts, or the post-scrape refresh order, read **[docs/listing-weekly.md](./docs/listing-weekly.md)**.

One estimator (`product_velocity` / `velocity_at`): cards show `price * v_hat * 30`; weekly rows are the 7-day sum. Label `measured` as terukur and everything else as perkiraan. Do **not** revive `weekly_snapshots` (frozen 2026-06-08) or reconstruct omset as `price * delta * 4`.

## SEO, static pages & AI discoverability

Before changing titles, competitor comparisons, pricing copy on the public site, or `llms.txt`, read **[docs/seo.md](./docs/seo.md)**.

- Static crawlable pages live at `perbandingan/`, `harga/`, `tentang/`, `cara-kerja/` (not inside the SPA).
- Weekly traffic loop (heartbeats, digest, `/riset/` gate, crawler log): **[docs/growth-loop.md](./docs/growth-loop.md)**.
- Competitor names (Datapinter, Tokpee, Shoptik) and prices must stay **factual** per `docs/pricing-research.md`; update `llms.txt` and `sitemap.xml` when facts change.
- New top-level static dirs must be added to `scripts/assemble-site.sh` (and redeployed with `bash scripts/deploy-static.sh`).

## Live database (Contabo)

The app uses **`https://api.larisid.com`**, not Supabase Cloud. Schema and edge
functions live on the Contabo VPS. **Never** `supabase db push --linked` or a
cloud `SUPABASE_ACCESS_TOKEN` — the old project `bzmvlraziqevqdyotvgy` is gone.

- SQL: `bash scripts/apply-selfhost.sh supabase/migrations/<file>.sql`
- Edge function: `bash scripts/deploy-function-selfhost.sh <slug>`
- Full notes: **[docs/self-host.md](./docs/self-host.md)** and [supabase/README.md](./supabase/README.md)

Never commit tokens, `.env`, or SSH private keys. Never paste service-role JWTs into tracked SQL.

## Shopee scraper (separate repo)

Scrapes run on Macs and push to self-host `https://api.larisid.com` (Contabo).
Canonical docs and dual-laptop agent rules live in the private scraper repo — **not** here:

- https://github.com/stevenwilson614/shopee_scraper  
- Start at `README.md` → `docs/AGENTS.md` → `docs/ARCHITECTURE.md`  
- Dual-host day5: `docs/DUAL_LAPTOP.md` (A = batches 1–17, B = 18–34)

After scraper code/doc changes: commit + push that repo; on the other laptop run `git pull` before scraping. Do not run Chrome CDP scrapes on the Contabo VPS by default.

## Shopee Live + Affiliate data

Not collected. Feasibility only: **[docs/live-affiliate-research.md](./docs/live-affiliate-research.md)** (scraper spike: `~/shopee_scraper/docs/LIVE_AFFILIATE_SPIKE.md`). Do not ship affiliate headcounts or live GMV as terukur. Do not start collectors or schema until that brief’s go/no-go and legal/ops gates are accepted.
