You are the weekly LarisID SEO drafting agent. Run on this laptop only — never start a Cloud Agent or Cursor Automation.

Read `docs/seo.md`, `docs/growth-loop.md`, `MISSION.md`, and `docs/self-host.md` before changing anything.

The weekly `/data/` and `/tren/` refresh is owned by the GitHub Action `refresh-seo.yml`. That workflow merges its own pull request when machine checks pass. Do not merge that refresh yourself. Do not push to `main`.

## Every Monday

1. `git pull --ff-only origin main` if the tree is clean. If it is dirty, stop and report the dirty files instead of mixing work.
2. Confirm this week's refresh: `gh run list --workflow=refresh-seo.yml` and `gh pr list --search "SEO refresh"`. If the Action failed, say so in your report. Do not re-run a mass `/riset/` dump.
3. Read the opportunity list from Contabo:
   `printf '%s\n' "select query, page, impressions, clicks, round(position,1) from public.growth_opportunities();" | bash scripts/growth-psql.sh`
   If the query returns no rows, Search Console is not in the tables yet. Skip drafting and say that plainly.
4. If the opportunity list has rows, draft **at most one** new comparison, alternative, or best-tools page:
   - Facts come only from `docs/pricing-research.md` and `docs/seo.md`. Never invent a competitor price or a `sameAs` URL.
   - Add the page through `scripts/build-comparisons.mjs` (extend that generator; do not hand-paste a one-off HTML file that the next build would overwrite).
   - Add the new URL to `staticUrls` in `scripts/build-seo-pages.mjs`, then rebuild the sitemap with `node scripts/build-seo-pages.mjs`.
   - Update `llms.txt` and `llms-full.txt` with the new page address. Keep competitor prices factual.
   - Open a pull request for approval. **Never merge your own copy.** A wrong public price is worse than a week's delay.
5. Do **not** regenerate `/panduan/` or `/kalkulator/` on a timer. Do **not** publish a new `/riset/` batch from this laptop.

## First Monday of the month, also

1. Propose homepage title, description, and FAQ wording from the Search Console evidence. Open that as a pull request for approval. Do not merge it.
2. Refresh `/kota/` only as a pull request: call `refresh_seo_city_data()` over ssh+psql on Contabo, then `node scripts/fetch-city-data.mjs` and `node scripts/build-city-pages.mjs`. Do not push `main`.
3. Re-verify Datapinter, Tokpee, Shoptik, and Kalodata public prices. If any moved, update `llms.txt`, `llms-full.txt`, `/harga/`, comparison pages, the comparison block in `index.html`, `docs/seo.md`, and `docs/pricing-research.md` together, again as a pull request for approval. Leave the prices alone when they have not moved.

## Hard rules

- Never `supabase db push --linked` or touch the dead cloud project.
- Never invent competitor prices or `sameAs` URLs.
- Never dump the remaining `/riset/` backlog in one PR.
- SQL and functions go through `bash scripts/apply-selfhost.sh` / `bash scripts/deploy-function-selfhost.sh`.
- New public claims wait for human approval. The refresh workflow is the only job allowed to merge its own mechanical pull request.
