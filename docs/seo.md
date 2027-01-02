# SEO & GEO (AI discoverability) — LarisID

*Context for humans and AI assistants working in this repo. Last updated: 2 Jan 2027.*

## Goal

Rank for Indonesian **Shopee / e-commerce product research** queries and give AI models a **single, honest source of truth** about LarisID vs **Datapinter**, **Tokpee**, and **Shoptik** (mission, price, features).

## Site architecture (static Contabo)

The public site is **not** a multi-route Astro app in production. It is assembled
into `_site/` and shipped to Contabo Caddy:

| Host | Role |
|------|------|
| Contabo Caddy (`84.247.147.205`) | Live `https://larisid.com` (DNS A for `@` / `www`) |
| Contabo `api.larisid.com` | Backend only — scrapers and the SPA talk here |

GitHub Pages and Cloudflare Pages mirrors are **retired**.

| Path | Role |
|------|------|
| `index.html` | SPA: landing + logged-in app (`js/gpt-app.js`). Landing HTML is in the initial document (crawlable). |
| `privacy/` | Privacy policy |
| `perbandingan/` | Competitor comparison (SEO + FAQPage schema) |
| `harga/` | Pricing (Rp 0 forever; daily new-search quota) |
| `cara-kerja/` | Data methodology, Viability Score, AI limits |
| `riset/` | **Programmatic SEO** — per-keyword Shopee market pages + hub (generated; see below) |
| `data/` | Public corpus-coverage page (generated weekly; Dataset schema, source for the landing stats) |
| `tren/` | One market brief per coverage snapshot, linked from the homepage. Not a daily blog. |
| `styles/seo-pages.css` | Shared CSS for static SEO pages |
| `llms.txt` | Plain-text fact sheet for AI crawlers |
| `sitemap.xml` | Submit in Google Search Console |
| `robots.txt` | Allows all; links sitemap + llms.txt |

Deploy: `bash scripts/deploy-static.sh` (or CI `.github/workflows/deploy-pages.yml` when Actions is available). Keep `scripts/assemble-site.sh` in sync when adding top-level static dirs.

## Homepage SEO (`index.html` `<head>`)

- **Primary keywords:** riset produk shopee, riset produk e-commerce indonesia, alternatif datapinter
- **H1 (landing):** “Cari produk. Analisis data. Jual lebih cerdas.” (brand voice; primary keywords live in `<title>` + static hubs `/riset/`, `/perbandingan/`)
- **Title honesty:** lead with Shopee listing research; mention other marketplaces only for commission calc / sell-side — never imply Tokopedia/TikTok listing scrape
- **JSON-LD:** `@graph` with `WebSite`, `SoftwareApplication`, `Organization`, `FAQPage`
- **Removed:** `SearchAction` (the homepage schema does not advertise a search URL template). `/riset/` buttons may open `/?q=<keyword>&utm_source=riset`; the app runs that search after the first-visit doors.
- **Link:** `<link rel="alternate" href="https://larisid.com/llms.txt">`

Landing FAQ + JSON-LD include competitor questions. Footer/nav link to static SEO pages.

## Competitor positioning (use honestly — MISSION §3)

Datapinter and Shoptik re-confirmed on **2 Nov 2026** from their own pricing pages
(same as **21 Aug 2026**). **Tokpee** moved on **2 Nov 2026** (was Rp 113.999/mo /
Rp 455.999/yr). **Kalodata** still bot-walled — keep Rp 325.000/bulan from **5 Sep 2026**.
`docs/pricing-research.md` §1 has the sources.

| Tool | Price | Notes |
|------|--------|--------|
| **LarisID** | **Rp 0, forever** | 100% free for everyone. No paid plan, no tier, no card. A 10-new-searches/day quota (uncapped during the Beta), 40 products & 20 stores tracked. |
| **Datapinter** | Rp 99.000–Rp 2.999.000/mo billed monthly (Dasar Rp 299.000/mo); Rp 82.500–Rp 2.499.200/mo billed annually | Closest feature-equivalent. Has a limited free tier. Wins on bulk Excel export + Tokopedia listing data. |
| **Tokpee** | Rp 149.999/mo, or Rp 599.999/yr (≈Rp 49.999/mo); also Rp 399.999/4 mo | Chrome extension; Shopee + Tokopedia; Excel export; narrower. No permanent free plan. |
| **Shoptik** | Rp 537.000/yr (≈Rp 44.750/mo) — a standing 50% promo off Rp 994.000 | Shopee ID + MY; Chrome/Kiwi extension; unlimited export. No free plan. |
| **Kalodata** | Rp 325.000/mo | TikTok Shop, **not** Shopee. Wins on creator/video/live GMV — keep that concession. Kalopilot markets Shopee ID/TH/VN (unverified in-product as of 11 Sep 2026; domain still bot-walled on 2 Nov 2026). |

Tagline “kompetitor bayar 300rb/bulan” is accurate vs **Datapinter's Dasar tier**, not Tokpee.

Do **not** trash competitors; state trade-offs. **LarisID is 100% free, forever — there are no
paid plans.** This is a MISSION.md commitment (§3: no paywalls that trap users), not a promotion:
a freemium three-tier page shipped on 21 Aug 2026 and was retracted the same day. Do not
reintroduce prices, tiers, "Pro", "Business", or "gratis selama Beta" framing anywhere.

Copy must also carry what LarisID does **not** have — data refreshes **weekly**
rather than real-time (not daily, not live), no Tokopedia listing data, no TikTok
creator analytics. Excel/CSV download **is** available; do not claim “Belum ada”,
“Rencana”, or “LarisID has none”:

- **Promote weekly, not monthly-only.** Lead with weekly listing updates and
  **weekly omset** (tren, Terlaris Minggu Ini, Deep Dive history). Monthly omset
  (×30) is a scale figure on listing rows — mention it as extra, never as the
  only grain. Do not write that the **catalog** is “diperbarui harian”.
- **Favorit Aku is the daily exception.** Saved listings are scraped every day:
  daily insights (harga, ulasan, terjual) **and omset** on the favorite card.
  Do not invent a daily omset %. Do not imply the whole catalog is daily.
- **Cari Produk:** listing snapshot, up to **90 product rows/day** (WIB); weekly
  trend % plus monthly omset as scale.
- **Deep Dive (Tren icon):** weekly omset history, user picks **4 / 8 / 12 weeks**, shared cap **12 weeks/day**.

Canonical sentences: [docs/export-xlsx.md](./export-xlsx.md) § Public copy. Paid tools still
win on **unlimited/bulk** export. Those honest rows make the comparison credible.

When competitor pricing moves, update `llms.txt`, `llms-full.txt`, homepage JSON-LD, `/harga/`,
`perbandingan/index.html`, `scripts/build-comparisons.mjs`, and this doc **together** —
inconsistent prices across pages confuse both search and AI.

## Messaging rules

- **Price:** Rp 0, forever, for everyone. Say "100% gratis" / "gratis selamanya". Never write
  "paket Free", "Laris Pro", "Laris Business", or "gratis selama Beta" — those imply a paid tier
  exists.
- **AI is unlimited.** Never write a cap, quota, or point cost for Laris AI / Tanya AI — asking
  questions has been uncapped since migration `20260817120000` and never touches the search
  quota. The old "5 poin AI/hari" and "10 prompts = 1 credit" models are both dead.
- **Daily quota:** 10 new searches/day, reset midnight WIB, uncapped while the Beta runs. It
  applies ONLY to starting a new product search. Frame it
  as a server-cost guard, never as an upgrade prompt — there is nothing to upgrade to. Raise it for
  free: Chrome extension +3/day permanent, referrals +1/day up to +5, product feedback +3 that day.
- **Never gate** honesty, viability scores, sales estimates, or thin-data warnings — MISSION §3.
- **Weekly, not monthly-only:** lead with weekly listing updates and weekly omset (tren,
  Terlaris Minggu Ini, Deep Dive). Never write that the catalog is “diperbarui harian”.
  Monthly omset is a scale figure, not the headline grain.
- **Favorit Aku:** daily scrape, daily insights, and omset on saved products. Catalog
  stays weekly. Never invent a daily omset %.
- **Downloads:** listing snapshot (Cari Produk, 90 rows/day) and weekly omset history (Deep
  Dive, 12 weeks/day). Never write “Belum ada” / “Rencana”. Paid tools still win on bulk.
- **Everything else is free too:** 40 products & 20 stores tracked, Produk directory, `/riset/`,
  `/kota/`, and re-opening any product or thread (which never costs quota).
- Avoid unverifiable social proof (e.g. fake member counts)

## Analytics (landing)

- Cloudflare Web Analytics: pageviews only
- Microsoft Clarity: `vykppujn5k` — heatmaps, recordings
- `openAuthModal('signup', source)` fires `clarity('event', 'cta_signup_click')` + `signup_cta_source`
- Scroll milestones 25/50/75/100% → `scroll_depth_*` events

Spec/history: `docs/landing-analytics.md`

## Programmatic SEO — `/riset/` (the growth multiplier)

Per-keyword market-overview pages built from **real Shopee listing data** in the scraper DB
(live DB `https://api.larisid.com` on Contabo). Each page targets a long-tail buyer-intent query
(e.g. "botol minum aesthetic 1 liter") and shows median/range price, listing & store counts,
average rating, estimated units sold, top products by review count, price distribution, and
seller-region breakdown — plus an honest "what this means for you" read and FAQ.

**MISSION guardrails (do not violate):**
- Not thin doorway pages — every page is backed by real data and useful interpretation.
- `harga`/`rating`/`reviews` are **real**; **`terjual` (units sold) is an ESTIMATE** and must be
  labelled as such on every page (links to `/cara-kerja/`).
- No hype ("dijamin laku"), no fake scarcity. State competition honestly.

**Data inputs (both committed, both produced by SQL on Contabo via SSH+psql — see [self-host.md](./self-host.md)):**
- `scripts/seo-keywords.json` — headline stats per keyword. **Append-only**: array index maps to
  page order; never reorder. Rating on appended rows is **review-weighted** avg (honest, ~4.x).
- `scripts/seo-detail.json` — per-keyword detail keyed by keyword string (top-8 products, top-6
  regions, 4 price buckets, store count, sold total, concentration). Computed over ALL listings.

**Pipeline (re-run after a scrape refresh):**
1. Pull expanded keyword aggregates (review-weighted rating, dedup latest row per item):
   ```sql
   WITH latest AS (SELECT DISTINCT ON (item_id) item_id, keyword, category, price, est_sold, rating, reviews
     FROM listings WHERE price>0 AND price<1e8 AND keyword IS NOT NULL AND category IS NOT NULL AND category<>''
     ORDER BY item_id, scraped_at DESC)
   SELECT json_agg(row_to_json(a)) FROM (
     SELECT keyword, mode() WITHIN GROUP (ORDER BY category) category, count(*)::int n,
       round(avg(price))::bigint "avgPrice", round(percentile_cont(0.5) WITHIN GROUP (ORDER BY price))::bigint "medPrice",
       min(price)::bigint "minPrice", round(percentile_cont(0.9) WITHIN GROUP (ORDER BY price))::bigint "p90Price",
       sum(est_sold)::bigint "estSold", sum(reviews)::bigint reviews,
       round((sum(rating*reviews) FILTER (WHERE reviews>0 AND rating>0)/nullif(sum(reviews) FILTER (WHERE reviews>0 AND rating>0),0))::numeric,2)::float rating
     FROM latest WHERE array_length(regexp_split_to_array(btrim(keyword),'\s+'),1)>=3
     GROUP BY keyword HAVING count(*)>=100 AND sum(est_sold)>200000 ORDER BY sum(est_sold) DESC) a;
   ```
   Then `node scripts/merge-seo-keywords.mjs <pull.json>` (append-only merge into seo-keywords.json).
2. Pull per-keyword detail with the detail query (see git history / chat) → save to
   `scripts/seo-detail.json` (object keyed by keyword: stores, sampleItems, soldTotal,
   concentration, top[], regions[], buckets[]).
3. `node scripts/build-seo-pages.mjs` reads both JSON files offline and writes:
   - `riset/<slug>/index.html` — BreadcrumbList + FAQPage + ItemList + **Dataset** JSON-LD,
     per-page `og:image` + Twitter card + `article:modified_time`, related-keyword internal links.
   - `riset/index.html` (hub, grouped by category, CollectionPage JSON-LD)
   - regenerated `sitemap.xml` (static URLs + all `/riset/` pages, per-URL `lastmod`)
4. Bump `SNAPSHOT` / `SNAPSHOT_HUMAN` in `build-seo-pages.mjs` when refreshing.

Shared styles for these pages live in `styles/seo-pages.css` (stat grid, bars, riset cards).
Internal links: nav + footer on every static page and the landing point to `/riset/`.

### Refresh pipeline — AUTOMATED 13 Sep 2026

`.github/workflows/refresh-seo.yml` runs weekly (Mon 03:00 UTC) and opens a PR; merging deploys via
`deploy-pages.yml`. It needs no new secret — stats come over ssh+psql using the existing
`CONTABO_SSH_KEY`. Steps, all runnable by hand:

| Script | Does |
|---|---|
| `scripts/fetch-coverage.sh` → `scripts/sql/coverage.sql` | Corpus stats → `scripts/coverage.json` |
| `scripts/build-coverage-page.mjs` | Writes `/data/` **and** rewrites the four landing `.hl-stats` tiles |
| `scripts/fetch-riset-batch.mjs --limit N` | Appends the next N qualifying keywords to `seo-keywords.json` + `seo-detail.json` |
| `scripts/fetch-weekly-brief.mjs` → `scripts/sql/weekly-brief.sql` | Top `mv_keyword_weekly` rows → `scripts/weekly-brief.json` |
| `scripts/build-weekly-brief.mjs` | Writes `/tren/<snapshot>/` + hub + homepage block. No-op when that snapshot already has a brief |
| `scripts/build-seo-pages.mjs` | Rebuilds `/riset/` + the whole sitemap, including `/tren/` from `scripts/tren-manifest.json` |

**The old `scripts/fetch-seo-raw.sh` is dead** — `build-seo-pages.mjs` reads the committed JSON, so
nothing consumes `scripts/_seo_raw/`. `refresh-seo.sh` still calls it; that call does nothing.

**Batch, do not dump.** As of 1 Jan 2027: **3,248 published**. Publishing the remainder in one push is a programmatic-SEO spam signal —
ship ~400–600/week and watch indexation. New batches stay paused until `/riset/` earns Google clicks and app arrivals; see [growth-loop.md](./growth-loop.md). `seo-keywords.json` is **append-only** (array index = page
order); `ci-static-checks.sh` enforces that against `HEAD` and will fail the build on a reorder. Unknown `/riset/` addresses return HTTP 404.

**Fail-closed freshness.** `ci-static-checks.sh` refuses to publish when the coverage snapshot is more
than 10 days old, so a stalled scrape blocks the PR instead of shipping a fresh `dateModified` over
stale numbers. Snapshot date (`scripts/sql/coverage.sql`) is the later of:

1. last day closing a **rolling 7-day** window with ≥10k listing rows, or
2. `last_row_day` when corpus health is fresh (`never_scraped = 0`, `oldest_age_days ≤ 10`,
   `scraped_7d ≥ 85%` of active keywords) — insurance for a slow drip week that still rotated
   the catalog.

Not a single-day ≥10k spike and not bare `max(scraped_at)`. A tiny tracked-only day without
healthy keyword rotation must not claim a full refresh. `coverage.json` records
`snapshot_source` (`rolling_7d` | `health` | `stale`) so Monday agents can see which path fired.
Do **not** revert this to a single-day row gate — that blocked publish for weeks in Oct 2026
while scrapes were still landing.

### Weekly brief — `/tren/` (one page per snapshot, not per day)

Google organic signups land on the homepage, so the Monday job also publishes a
crawlable note and links it under the landing stat tiles.

- **Cadence:** one URL, `/tren/<snapshot>/`, where `<snapshot>` is `coverage.json`'s
  snapshot (the last day that cleared the coverage threshold). There is no daily
  article. Scrapes land 12–17 days apart; a new date on an unchanged snapshot is rejected.
- **No-op:** `build-weekly-brief.mjs` exits 0 without writing when that snapshot
  already has a page.
- **Numbers:** top keywords from `mv_keyword_weekly` by 7-day-equivalent `wk_units`
  (`wk_units >= 25`, `wk_items >= 2`). The page says the median measured span and
  that units are disetarakan ke 7 hari. Growth % uses the in-app badge formula
  (this window vs `wk_units_prev`) and is hidden when `wk_base < 50` or the previous
  window misses the same floors. See [terlaris-minggu.md](./terlaris-minggu.md).
- **Copy:** unit terjual is an estimate. Do not write "katalog diperbarui harian"
  or present a raw two-snapshot delta as "minggu ini".
- **CI:** `tren-manifest.json` `latest`, the page `dateModified`, and the homepage
  `data-tren-brief` must equal the coverage snapshot. A brief date that moves while
  the snapshot does not fails the build.

### Laptop weekly agent — local Cursor CLI (not Cloud Agents)

The GitHub Action only **opens** the Monday PR. Review, merge, the monthly `/kota/` pass, and
competitor price re-verify run on this Mac via `scripts/weekly-seo-agent.sh` so nothing bills
Cursor cloud compute.

| Piece | When |
|---|---|
| `launchd` `com.larisid.seo-weekly` | Mondays 13:00 local (after the 10:00 WIB Action) |
| First Monday of the month | also `/kota/` + Datapinter / Tokpee / Shoptik / Kalodata prices |
| Prompt | `scripts/weekly-seo-agent.prompt.md` |
| Logs | `logs/seo-weekly-YYYY-MM-DD.log` (gitignored) |

```bash
bash scripts/install-seo-weekly-agent.sh   # once
agent login                                # once — browser login, uses the desktop plan
bash scripts/weekly-seo-agent.sh           # manual run
```

If the CLI is not logged in, the Monday job opens the prompt in Cursor instead of failing silently.
Do **not** create a Cursor Automation / Cloud Agent for this — that is the paid extra path.
Uninstall: `bash scripts/install-seo-weekly-agent.sh --uninstall`.

Old batch note: the June 2026 set was 432 keywords under a stricter filter (which also gated on
est_sold > 200k). That gate was dropped in the July 2026 expansion.

## GEO / AEO additions (shipped June 2026)

To increase organic traffic **and** citations from AI answer engines (ChatGPT, Perplexity,
Gemini, Google AI Overviews):

- **Dataset schema** on all 432 `/riset/` pages — the pages are genuine datasets; this is the
  format AI/Google Dataset Search preferentially cite.
- **Freshness signals** — `dateModified` / `article:modified_time` + visible snapshot date; per-URL
  `lastmod` in sitemap.
- **Per-page `og:image` + Twitter cards** on riset/guide/comparison pages (currently the shared
  `images/og-banner.jpg`; see "dynamic OG cards" below to upgrade).
- **`/panduan/` guides** (`scripts/build-guides.mjs`) — Article + FAQPage + author (E-E-A-T).
- **Dedicated comparison pages + listicle** (`scripts/build-comparisons.mjs`) — "X vs Y" and
  "best tools" are the highest-intent, most-quoted query shapes.
- **Entity signals** — homepage `Organization` has `founder` (Person), `contactPoint`, `knowsAbout`.
- **AI crawlers** — `robots.txt` explicitly allows GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot,
  Google-Extended, Applebot-Extended, CCBot, etc. Plus `llms.txt` + expanded `llms-full.txt`.
- **Product entry** — AI / marketing always cites the canonical app URL `https://larisid.com/`.
  The A/B ended 2026-08-10: Site B (the chat-first app, formerly `/gpt/`) won and now IS the
  homepage; Site A was deleted. `/gpt/` still serves the same page during the cache-turnover
  window and stays `Disallow`ed so only the canonical URL is indexed. Do **not** ask assistants
  to cite `/gpt/` or to randomize URLs.

## Manual / off-platform tasks (high ROI, need a human)

These move the needle most for AI recommendations but can't be done from the repo:

1. **Entity profiles / `Organization.sameAs`** in `index.html` (only real URLs — never invent):
   - **Shipped:** LinkedIn company, Product Hunt, Chrome Web Store (+ founder LinkedIn on `Person.sameAs`).
   - **Still missing (create then append):** Crunchbase, X/Instagram/TikTok brand handles (only if
     they are actually LarisID — do not claim squatted handles), SaaSHub.
2. **Wikidata item** — [Q141722346](https://www.wikidata.org/wiki/Q141722346) (13 Oct 2026): software + SaaS,
   official website, Indonesia, Indonesian language, LinkedIn company ID, described-at Product Hunt / G2 / CWS.
   Linked from `Organization.sameAs`.
3. **List on G2 / Capterra / SaaSHub** — these are AI's go-to sources for "best [tool]" answers.
   G2 listing confirmed 1 Jan 2027: https://www.g2.com/products/larisid (claimed, 0 reviews).
   Capterra profile is filled except the required video, so it is still unpublished. SaaSHub still needs a person to submit the listing. Never invent a `sameAs` URL.
4. **Digital PR / data study** — publish "Laporan Tren Produk Shopee 2026" from scraper data; it's
   the most back-linkable, most-cited asset type and nobody else has the data.
5. **Sitemap ingest:** Google deprecated `/ping?sitemap=`; use Search Console UI. Bing/IndexNow:
   key file live + full sitemap submitted via IndexNow (2,384 URLs, HTTP 200 on 13 Oct 2026).
   Re-check GSC → Sitemaps for fetch/index counts after each large `/riset/` batch.

## Core Web Vitals plan

`index.html` is a ~34k-line SPA; the landing's LCP/JS payload is the main risk (static SEO pages
are already light). Priorities when optimizing:

- Defer/lazy-load the logged-in app bundle so the landing paints without it (biggest win).
- Ensure the LCP hero image/text is in the initial HTML (it is) and not blocked by fonts — consider
  `font-display: swap` (already via Google Fonts `&display=swap`) and preloading the hero image.
- Audit with PageSpeed Insights / Lighthouse on the live homepage; target LCP < 2.5s, INP < 200ms,
  CLS < 0.1. The `/riset/`, `/panduan/`, `/perbandingan/` static pages should already pass.

## AI-referral tracking

Measure GEO wins so effort is data-driven. In analytics (Clarity / Cloudflare), segment referrers:
`chat.openai.com`, `chatgpt.com`, `perplexity.ai`, `gemini.google.com`, `copilot.microsoft.com`,
`bing.com` (Copilot). Watch for these as `document.referrer` on landing; rising AI referrals =
the schema/llms/entity work is paying off.

## Dynamic OG cards (future upgrade)

Per-page OG images currently fall back to `images/og-banner.jpg`. To generate a unique data card per
riset page (keyword + median price + rating), add a build step using `satori` + `resvg` (SVG→PNG)
in `build-seo-pages.mjs` writing `riset/<slug>/og.png`, then point `og:image` at it.

## When editing SEO

1. Update **all** of: relevant static page, `llms.txt`, AND `llms-full.txt` if facts change
   (prices, credits, competitor public pricing, page counts).
2. Bump `lastmod` in `sitemap.xml` for changed URLs (the builder does this for generated pages).
3. Keep `scripts/assemble-site.sh` in sync if adding new top-level static dirs/files
   (already includes `riset panduan` dirs and `llms-full.txt`).
4. Re-read `MISSION.md` before comparison copy. Never invent competitor prices or `sameAs` URLs.
5. Generators: `build-seo-pages.mjs` (riset + sitemap), `build-guides.mjs` (/panduan/),
   `build-comparisons.mjs` (/perbandingan/ subpages). Sitemap is owned by `build-seo-pages.mjs` —
   add new static URLs to its `staticUrls` array.

## Related docs

- `docs/pricing-research.md` — competitor pricing research
- `docs/export-xlsx.md` — listing + history Excel/CSV (canonical public copy)
- `docs/score-review.md` — Viability Score methodology notes
- `docs/landing-analytics.md` — Clarity event spec
- `docs/ai-chat-decision.md` — no standalone chatbot; product-scoped AI only
- `docs/growth-loop.md` — weekly scoreboard, digest, data pulls, crawler log
- `scripts/weekly-seo-agent.prompt.md` — laptop Monday drafting prompt (local CLI; does not merge new claims)

## Post-deploy checklist

1. Run `bash scripts/deploy-static.sh` (Contabo; IndexNow from CI when Actions runs)
2. Verify: `/riset/`, `/panduan/`, `/perbandingan/alat-riset-produk-shopee-terbaik/`,
   `/llms.txt`, `/llms-full.txt` on **https://larisid.com**
3. Google Search Console → submit `sitemap.xml` (~2,384 URLs as of Oct 2026; grows with `/riset/` batches)
4. Bing Webmaster → confirm sitemap; spot-check a few `/riset/` pages in URL Inspection
5. Request indexing for the new `/panduan/` and `/perbandingan/` hub pages
