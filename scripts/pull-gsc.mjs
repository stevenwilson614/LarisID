#!/usr/bin/env node
/**
 * Pull last week's Search Console queries and pages into growth_gsc_rows.
 * Auth: GSC_ACCESS_TOKEN (GitHub Workload Identity) or GSC_SERVICE_ACCOUNT_JSON.
 * Skips cleanly if neither is set.
 */
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

async function tokenFromJson(raw) {
  const sa = JSON.parse(raw);
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/webmasters',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const sig = crypto.createSign('RSA-SHA256').update(`${header}.${claim}`).sign(sa.private_key, 'base64url');
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claim}.${sig}`,
    }),
  });
  const tokenJson = await tokenRes.json();
  if (!tokenRes.ok) {
    console.error('GSC token failed', tokenJson);
    process.exit(1);
  }
  return tokenJson.access_token;
}

const accessToken = (process.env.GSC_ACCESS_TOKEN || '').trim();
const rawJson = (process.env.GSC_SERVICE_ACCOUNT_JSON || '').trim();
if (!accessToken && !rawJson) {
  console.log('SKIP: GSC_ACCESS_TOKEN and GSC_SERVICE_ACCOUNT_JSON are not set');
  process.exit(0);
}
const token = accessToken || await tokenFromJson(rawJson);

function mondayWib(d = new Date()) {
  const wib = new Date(d.getTime() + 7 * 3600e3);
  const day = wib.getUTCDay() || 7;
  wib.setUTCDate(wib.getUTCDate() - (day - 1) - 7);
  return wib.toISOString().slice(0, 10);
}
const weekStart = mondayWib();
const weekEndDate = new Date(`${weekStart}T00:00:00Z`);
weekEndDate.setUTCDate(weekEndDate.getUTCDate() + 6);
const weekEnd = weekEndDate.toISOString().slice(0, 10);

async function siteVisible(candidate) {
  const probe = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(candidate)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return probe.ok;
}

async function addSite(candidate) {
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(candidate)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.ok;
}

const sites = ['sc-domain:larisid.com', 'https://larisid.com/'];
let site = null;
for (const candidate of sites) {
  if (await siteVisible(candidate)) { site = candidate; break; }
}
if (!site) {
  for (const candidate of sites) {
    if (await addSite(candidate) && await siteVisible(candidate)) { site = candidate; break; }
  }
}
if (!site) {
  console.error('GSC property larisid.com is not visible to this service account');
  process.exit(1);
}

async function query(dimensions) {
  const res = await fetch(
    `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        startDate: weekStart,
        endDate: weekEnd,
        dimensions,
        rowLimit: 5000,
      }),
    },
  );
  const json = await res.json();
  if (!res.ok) {
    console.error('GSC query failed', json);
    process.exit(1);
  }
  return json.rows || [];
}

const queryRows = await query(['query']);
const pageRows = await query(['page']);
const rows = [
  ...queryRows.map((r) => ({
    week_start: weekStart,
    query: r.keys[0] || '',
    page: '',
    clicks: r.clicks || 0,
    impressions: r.impressions || 0,
    position: r.position ?? null,
  })),
  ...pageRows.map((r) => ({
    week_start: weekStart,
    query: '',
    page: r.keys[0] || '',
    clicks: r.clicks || 0,
    impressions: r.impressions || 0,
    position: r.position ?? null,
  })),
];

const stored = spawnSync('node', ['scripts/growth-store.mjs'], {
  input: JSON.stringify({ kind: 'gsc', rows }),
  encoding: 'utf8',
  stdio: ['pipe', 'inherit', 'inherit'],
  env: process.env,
});
process.exit(stored.status ?? 1);
