# Alat on-demand shop scrape (Mac)

Live on the main LarisID SPA (`js/gpt-alat-preview.js`). First visit shows
**Seller baru / Sudah punya toko**. The first **Sudah punya toko** door is
paste-URL, then kabar/kontak while the scrape runs. After that door is
finished — and for Seller baru, Lewati, or Hapus toko — paste-URL skips
kabar, pilih kompetitor, and analisis: full-page fun facts, then the bench,
with the first listing and its top two kompetitor saved in the background.
`?preview=off` turns the doors off. Contabo queues the job; **Steven’s
MacBook Pro** polls and scrapes (~1 min budget). Result is a private
`ext_shop_claim_snapshots` row — same as the Chrome extension claim.
Extension stays the backup. The pasted URL and chosen products are saved
on the signed-in profile (`user_store_profiles`, `user_tracked_products`).

On the connect step, **Lewati dulu** skips adding a shop — lands on the normal
home with My Toko in nav so they can paste later.

## Pieces

| Piece | Where |
|-------|--------|
| Queue + RPCs | `supabase/migrations/20260918120000_ext_shop_scrape_jobs.sql` |
| SPA | `js/gpt-alat-preview.js` — first door: URL → Kabar → poll → Kompetitor. Later: URL → fun-facts poll → bench |
| Mac worker | `~/shopee_scraper/shop_claim_worker.py` |

`match_titles_to_keywords` maps a shop's titles onto product markets (token coverage ≥ 0.6 and the keyword's first word in the title). A brand or shop keyword returns `parent_keyword` when one is set, so Kompetitor is not a list of one reseller. See [search-resolver.md](./search-resolver.md).

RPCs:

- `request_shop_scrape(client, url, shop_id?, name?)` — anon/auth
- `get_shop_scrape_job(job_id, client)` — SPA poll
- `claim_shop_scrape_jobs(host, limit)` — service_role (Mac)
- `complete_shop_scrape(...)` — service_role → private snap

Does **not** merge into `public.listings`.

Mac worker (2026-11-05): a username paste (`shopee.co.id/{slug}`, query string
ignored) is matched to an exact `mv_shops.store_name` (`_` and `-` tried as
spaces) before any scrape. `/{slug}/search` is a Shopee 404 and is not
requested. When the name is new, the worker opens `/{slug}` and reads
`get_shop_info`, or the redirect to `/shop/{id}`. An empty grid on one Chrome
port is retried on the next port. `90309999` or a captcha finishes as
`blocked`.

The product pass opens a throwaway tab on a Chrome port that is still loading
keyword search (not the traffic-verify wall) and reads the page's own
`/api/v4/search/search_items` for `/shop/{id}/search`, page 0 and page 1,
capped at 60. A hand-rolled `fetch()` of that API returns error `90309999`.
Port 9225 was on that wall on 2026-11-05 and recorded `n=0` for every shop,
including ones whose header loaded. A healthy port returned Shakillabyzahra's
grid (`total_count` 38). Jobs that only saw `90309999` or a captcha finish as
`blocked`, not `empty`.

**Host pin:** only **Stevens-MacBook-Pro** (laptop B, `acct614`, CDP 9224/9225)
claims `ext_shop_scrape_jobs` — same as Minta info. Laptop A (`SOWs-MacBook-Pro`)
must not drain these. SPA only enqueues via `request_shop_scrape` to Contabo;
Steven’s Mac polls. After scraper fixes: on B run `cd ~/shopee_scraper && git pull`
and keep `shop_claim_worker.py` or `run_all` / `tracked_pass` (which call
`drain_priority_shop`) running.

## Run on Steven’s Mac

```bash
cd ~/shopee_scraper
# Keep Playwright Shopee session logged in (same shopee_session/ as keyword scrapes)
python3 shop_claim_worker.py          # poll every 2s
# or: python3 shop_claim_worker.py --once
```

Leave this running whenever the laptop is up. Idle cost is one PostgREST RPC
every 2s. Override host id with `SCRAPE_HOST` if needed.

Apply SQL on Contabo (never cloud push):

```bash
bash scripts/apply-selfhost.sh supabase/migrations/20260918120000_ext_shop_scrape_jobs.sql
```

## Verify jobs

`ext_shop_scrape_jobs.kind` is `catalog` (everything above) or `verify`
(Verifikasi toko in My Toko, see [`mytoko-bench.md`](./mytoko-bench.md#verifikasi-toko)).
A verify job asks one question: does the public description of shop X contain
the code we gave user Y?

Migration: `supabase/migrations/20261231120000_shop_verification.sql`.
Rollback: `supabase/rollbacks/20261231120000_shop_verification_rollback.sql`.
**Not applied yet.** It goes on the database only in test stage 3, after approval.

| Piece | Who can call | What it does |
|-------|--------------|--------------|
| `user_shop_verifications` | owner reads own rows | one row per `(user_id, shop_id)`: code, expiry, `verified_at`, last result |
| `shop_verify_start()` | signed-in user | code for the shop in `user_store_profiles` (7 days, max 20 shops per user) |
| `shop_verify_check()` | signed-in user | queues one verify job. One open job at a time, 10 per user per day, refuses when 30 are open |
| `shop_verify_status()` | signed-in user | code, open job, last result, checks left |
| `shop_verify_public(p_user_id)` | anyone | the user's already-public Shopee links whose shop is verified |
| `claim_shop_verify_jobs(p_host, p_limit)` | service role | worker claim. Returns the shop id, never the code |
| `complete_shop_verify(p_job_id, p_host, p_ok, p_description, p_error, p_username, p_store_name)` | service role | matches the code in SQL and answers `verified`, `code_not_found`, `blocked`, `read_failed`, `shop_mismatch`, or `no_code` |

`claim_shop_scrape_jobs` skips verify rows, so an old worker never picks one up.
The description text is compared and thrown away. It is not stored.

Worker (`shopee_scraper`, branch `shop-verify` until go-live):

- `shop_verify.py` reads the shop page over CDP. It opens `https://shopee.co.id/shop/{id}`
  built from the numeric id, never a URL a user typed. Only Shopee's shop-info
  response for that exact shop id counts. Page text and product descriptions
  never count, because a buyer can put text there (reviews, chat previews).
- A captcha, login wall, or traffic-verify page is reported as `blocked`, not as
  "code not found". The worker tries at most two browser ports per job.
- `shop_claim_worker.py` drains verify jobs before catalog jobs. If the RPC does
  not exist yet it backs off for 10 minutes and carries on with catalog jobs.
- Same host pin as above: only Stevens-MacBook-Pro opens shop pages.

```bash
# laptop B, by hand
python3 shop_claim_worker.py --once --verify-only              # one verify job, nothing else
python3 shop_claim_worker.py --once --verify-only --force-blocked   # report "blocked" without opening Shopee (test 3.8)
python3 test_shop_verify.py                                    # offline parsing tests, no network
```

Test stages (nothing reaches `main` before stage 3 passes):

1. **Read test, laptop B, no database.** `python3 shop_verify_probe.py <shop url or id> --expect LARIS-XXXXXX --schedule 0,1,5,15`.
   Read-only. Stops for good at the first captcha, at 15 reads, and never reads
   twice within 60 s. Every read is logged to `shop_verify_probe.log`, including
   the description text so the store can be put back as it was.
2. **Database test, rolled back.** `bash scripts/test-shop-verify-stage2.sh`
   runs the migration, the cases in `scripts/sql/shop-verify-stage2-cases.sql`,
   and the rollback inside one transaction that ends in `ROLLBACK`, then checks
   that nothing stayed. `--print` shows the SQL without running it.
   Last run 2026-12-31: 82 passed, 0 failed, locks held 1.3 s, nothing persisted.
3. **End to end with a real store.** Apply the migration, run the worker by hand
   on laptop B, click through on localhost and on `stage.larisid.com`.

To undo after stage 3: `bash scripts/apply-selfhost.sh supabase/rollbacks/20261231120000_shop_verification_rollback.sql`.
It drops the table, the verify jobs, the two columns, and the functions, and
puts `claim_shop_scrape_jobs` back as it was.
