# Growth loop

Self-operating traffic loop for the 10x Indonesian visitor target. Read [MISSION.md](../MISSION.md) before changing public claims.

Target: **1,550 → 15,500 Indonesian new app visitors per 60 days** (about 1,800 a week). First gate is **2x**: about 350–400 Indonesian visitors a week, with the sign-in rate still near 31%.

## Who does what

| Cadence | Job | Where |
|---|---|---|
| Hourly | Missed-job, ChatGPT-drop, citation-loss, burst alerts | `ops-watchdog` |
| Nightly 01:10 WIB | Crawler roll-up from the Caddy access log | Contabo cron `crawler-rollup.py` |
| Monday 08:00 WIB | Scoreboard digest by email and WhatsApp | `growth-digest` |
| Monday 09:00 WIB | Search Console, Cloudflare, citation pulls | `.github/workflows/growth-data.yml` |
| Monday 10:00 WIB | Refresh `/data/` and `/tren/`; `/riset/` only if the gate is open; self-merge when checks pass | `.github/workflows/refresh-seo.yml` |
| Monday 13:00 WIB | Draft at most one comparison page for approval | laptop `scripts/weekly-seo-agent.sh` |

Every job writes `growth_job_runs`. A required job with no successful heartbeat in its window raises a WhatsApp alert the same day.

## `/riset/` gate

`growth_riset_gate()` pauses new batches until four weeks of Search Console data exist. After that, a batch publishes only when `/riset/` pages earned Google clicks and sent visitors into the app over the last four weeks. `/data/` and `/tren/` still refresh every week.

## What stays human

One time:

1. `agent login` on the laptop.
2. Search Console access is in place. The Monday job impersonates `larisid-gsc@larisid-497814.iam.gserviceaccount.com` through GitHub Workload Identity (`github-actions` pool, provider `github`, repo `stevenwilson614/LarisID`). That service account is a verified owner of `larisid.com`. This Google org blocks JSON keys, and Search Console currently rejects adding a new service-account email as a user. `GSC_SERVICE_ACCOUNT_JSON` remains an optional fallback if a key ever exists.
3. Cloudflare analytics token and account id are in GitHub (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`). The token has Account Analytics Read. As of 2 Jan 2027 the Cloudflare Web Analytics site for `larisid.com` showed 0 page views, so an empty weekly pull can be real.
4. OpenAI API key as `OPENAI_API_KEY` for the weekly citation stand-in. The Personal OpenAI project still needs credits before a key can run.
5. Confirm the G2 listing in the homepage `sameAs` is real. Create Capterra and SaaSHub listings only if they are real — never invent a `sameAs` URL. Capterra is still unpublished until a YouTube, Vimeo, Vidyard, or Wistia video URL is added. SaaSHub asks a person to submit the listing.

Every week, about 15 minutes: read the Monday digest; approve or reject the one drafted page.

New competitor claims stay on a pull request. Paid Google Ads stay outside this loop.

## Apply

```bash
bash scripts/apply-selfhost.sh supabase/migrations/20270101100000_growth_loop.sql
bash scripts/deploy-function-selfhost.sh ops-watchdog
bash scripts/deploy-function-selfhost.sh growth-digest
bash scripts/schedule-growth-digest.sh
bash scripts/install-crawler-rollup.sh
```

Caddy access logs live on the VPS at `docker/volumes/logs/caddy/`. IP addresses are deleted before the line is written. Raw logs older than 7 days are removed.
