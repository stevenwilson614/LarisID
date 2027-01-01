#!/usr/bin/env node
/**
 * Insert growth-loop rows on Contabo over the same SSH+psql path as CI.
 * Reads a JSON payload from stdin:
 *   { kind: 'gsc'|'cf'|'citation'|'crawler', rows: [...] }
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const SSH_KEY = process.env.SSH_KEY || process.env.LARISID_SSH_KEY || `${process.env.HOME}/.ssh/larisid_hetzner`;
const HOST = process.env.CONTABO_HOST || 'root@84.247.147.205';

const raw = fs.readFileSync(0, 'utf8');
const payload = JSON.parse(raw);
const kind = payload.kind;
const rows = Array.isArray(payload.rows) ? payload.rows : [];

function lit(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return `ARRAY[${v.map((x) => lit(String(x))).join(',')}]::text[]`;
  return `'${String(v).replace(/'/g, "''")}'`;
}

let sql = '';
if (kind === 'gsc') {
  sql = rows.map((r) => `
    insert into public.growth_gsc_rows (week_start, query, page, clicks, impressions, position, pulled_at)
    values (${lit(r.week_start)}, ${lit(r.query || '')}, ${lit(r.page || '')}, ${lit(r.clicks || 0)}, ${lit(r.impressions || 0)}, ${lit(r.position)}, now())
    on conflict (week_start, query, page) do update
      set clicks = excluded.clicks, impressions = excluded.impressions, position = excluded.position, pulled_at = now();
  `).join('\n');
} else if (kind === 'cf') {
  sql = rows.map((r) => `
    insert into public.growth_cf_rows (week_start, path, referrer, views, pulled_at)
    values (${lit(r.week_start)}, ${lit(r.path || '')}, ${lit(r.referrer || '')}, ${lit(r.views || 0)}, now())
    on conflict (week_start, path, referrer) do update
      set views = excluded.views, pulled_at = now();
  `).join('\n');
} else if (kind === 'citation') {
  sql = rows.map((r) => `
    insert into public.growth_citation_checks (question, cited, cited_url, competitors, excerpt)
    values (${lit(r.question)}, ${lit(!!r.cited)}, ${lit(r.cited_url || null)}, ${lit(r.competitors || [])}, ${lit(r.excerpt || null)});
  `).join('\n');
} else if (kind === 'crawler') {
  sql = rows.map((r) => `
    insert into public.growth_crawler_days (day, crawler, page_group, fetches)
    values (${lit(r.day)}, ${lit(r.crawler)}, ${lit(r.page_group)}, ${lit(r.fetches || 0)})
    on conflict (day, crawler, page_group) do update set fetches = excluded.fetches;
  `).join('\n');
} else {
  console.error('unknown kind', kind);
  process.exit(1);
}

if (!rows.length) {
  console.log(`no ${kind} rows`);
  process.exit(0);
}

execFileSync('ssh', [
  '-i', SSH_KEY, '-o', 'StrictHostKeyChecking=no', '-o', 'ConnectTimeout=20', '-o', 'BatchMode=yes',
  HOST, 'docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1',
], { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
console.log(`stored ${rows.length} ${kind} rows`);
