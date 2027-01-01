#!/usr/bin/env node
/**
 * Pull last week's Cloudflare Web Analytics page views into growth_cf_rows.
 * Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID. Skips if missing.
 */
import { spawnSync } from 'node:child_process';

const token = process.env.CLOUDFLARE_API_TOKEN || '';
const account = process.env.CLOUDFLARE_ACCOUNT_ID || '';
if (!token || !account) {
  console.log('SKIP: CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID is not set');
  process.exit(0);
}

function mondayWib(d = new Date()) {
  const wib = new Date(d.getTime() + 7 * 3600e3);
  const day = wib.getUTCDay() || 7;
  wib.setUTCDate(wib.getUTCDate() - (day - 1) - 7);
  return wib.toISOString().slice(0, 10);
}
const weekStart = mondayWib();
const start = `${weekStart}T00:00:00+07:00`;
const endDate = new Date(`${weekStart}T00:00:00+07:00`);
endDate.setUTCDate(endDate.getUTCDate() + 7);
const end = endDate.toISOString();

const query = `
query($account: String!, $start: Time!, $end: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumPageloadEventsAdaptiveGroups(
        filter: { datetime_geq: $start, datetime_lt: $end, requestHost: "larisid.com" }
        limit: 10000
      ) {
        count
        dimensions { requestPath refererHost }
      }
    }
  }
}`;

const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ query, variables: { account, start, end } }),
});
const json = await res.json();
if (!res.ok || json.errors) {
  const msg = JSON.stringify(json.errors || json).slice(0, 500);
  console.error('Cloudflare analytics failed', msg);
  if (/not authorized|authz|permission/i.test(msg)) {
    console.error('Need a Cloudflare token with Account Analytics Read on this account.');
  }
  process.exit(1);
}
const groups = json?.data?.viewer?.accounts?.[0]?.rumPageloadEventsAdaptiveGroups || [];
const rows = groups.map((g) => ({
  week_start: weekStart,
  path: g.dimensions?.requestPath || '',
  referrer: g.dimensions?.refererHost || '',
  views: g.count || 0,
}));

const stored = spawnSync('node', ['scripts/growth-store.mjs'], {
  input: JSON.stringify({ kind: 'cf', rows }),
  encoding: 'utf8',
  stdio: ['pipe', 'inherit', 'inherit'],
  env: process.env,
});
process.exit(stored.status ?? 1);
