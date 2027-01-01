#!/usr/bin/env node
/**
 * Ask a fixed set of Indonesian seller questions through the OpenAI API with
 * web search, and record whether LarisID is cited. Stand-in for the ChatGPT
 * app; the real measure stays visitors tagged utm_source=chatgpt.com.
 * Needs OPENAI_API_KEY. Skips if missing.
 */
import { spawnSync } from 'node:child_process';

const key = process.env.OPENAI_API_KEY || '';
if (!key) {
  console.log('SKIP: OPENAI_API_KEY is not set');
  process.exit(0);
}

const QUESTIONS = [
  'alat riset produk shopee terbaik',
  'alternatif datapinter gratis',
  'cara riset produk shopee untuk pemula',
  'aplikasi cek produk terlaris shopee',
  'larisid vs datapinter',
  'alternatif kalodata gratis',
  'riset pasar shopee gratis',
  'tools riset produk untuk seller shopee indonesia',
  'aplikasi analisa produk shopee',
  'cara melihat omset kompetitor shopee',
];
const COMPETITORS = ['datapinter', 'tokpee', 'shoptik', 'kalodata'];

function extractText(body) {
  if (typeof body.output_text === 'string') return body.output_text;
  const chunks = [];
  for (const item of body.output || []) {
    for (const c of item.content || []) {
      if (c.text) chunks.push(c.text);
      if (c.type === 'output_text' && c.text) chunks.push(c.text);
    }
  }
  return chunks.join('\n') || JSON.stringify(body).slice(0, 2000);
}

function citedUrl(text) {
  const m = String(text).match(/https?:\/\/(?:www\.)?larisid\.com[^\s)\]"']*/i);
  return m ? m[0] : null;
}

const rows = [];
for (const question of QUESTIONS) {
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: process.env.OPENAI_CITATION_MODEL || 'gpt-4.1',
      tools: [{ type: 'web_search_preview' }],
      input: `Jawab dalam bahasa Indonesia. Sebutkan sumber dan URL yang kamu pakai.\n\n${question}`,
    }),
  });
  const body = await res.json();
  if (!res.ok) {
    console.error('OpenAI citation check failed', question, JSON.stringify(body).slice(0, 400));
    process.exit(1);
  }
  const text = extractText(body);
  const url = citedUrl(text);
  const lower = text.toLowerCase();
  rows.push({
    question,
    cited: Boolean(url) || lower.includes('larisid'),
    cited_url: url,
    competitors: COMPETITORS.filter((c) => lower.includes(c)),
    excerpt: text.slice(0, 500),
  });
  console.log(`${question}: ${rows.at(-1).cited ? 'cited' : 'not cited'}${url ? ' ' + url : ''}`);
}

const stored = spawnSync('node', ['scripts/growth-store.mjs'], {
  input: JSON.stringify({ kind: 'citation', rows }),
  encoding: 'utf8',
  stdio: ['pipe', 'inherit', 'inherit'],
  env: process.env,
});
process.exit(stored.status ?? 1);
