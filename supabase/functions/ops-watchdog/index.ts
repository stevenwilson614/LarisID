// Hourly ops ping: scrape staleness, listing_weekly freshness, cron failures, AI spend.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { jwtRole } from '../_shared/auth.ts'

function nBurst(row: unknown): number {
  if (!row || typeof row !== 'object') return 0
  const n = Number((row as { bursts_excluded?: unknown }).bursts_excluded)
  return Number.isFinite(n) ? n : 0
}

function waTarget(phone: string): string | null {
  let d = String(phone || '').replace(/[^0-9]/g, '')
  if (!d) return null
  if (d.startsWith('0')) d = '62' + d.slice(1)
  if (d.startsWith('8')) d = '62' + d
  if (!d.startsWith('62') || d.length < 10) return null
  return d
}

serve(async (req) => {
  if (jwtRole(req) !== 'service_role') {
    return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })
  }
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const alerts: string[] = []

  // Extension rows keep listings.scraped_at fresh, so a silent catalog scraper
  // (scraped_24h = 0 for 22 days) never tripped the check below.
  const { data: health, error: healthErr } = await db.from('v_scrape_health')
    .select('scraped_24h,tracked_products,tracked_stale_today')
    .limit(1)
    .maybeSingle()
  if (healthErr) {
    alerts.push(`v_scrape_health unreadable: ${healthErr.message}`)
  } else {
    const scraped24 = Number(health?.scraped_24h || 0)
    const tracked = Number(health?.tracked_products || 0)
    const stale = Number(health?.tracked_stale_today || 0)
    if (scraped24 === 0) alerts.push('catalog scraper silent: v_scrape_health.scraped_24h = 0')
    if (tracked > 0 && stale >= tracked) alerts.push(`tracked products all stale: ${stale}/${tracked}`)
  }

  const { data: scrape } = await db.from('listings').select('scraped_at').order('scraped_at', { ascending: false }).limit(1)
  const scrapedAt = scrape?.[0]?.scraped_at ? new Date(scrape[0].scraped_at) : null
  if (!scrapedAt || Date.now() - scrapedAt.getTime() > 20 * 864e5) {
    alerts.push(`listings.scraped_at stale: ${scrapedAt ? scrapedAt.toISOString() : 'none'}`)
  }

  const { data: week } = await db.from('listing_weekly').select('week_start').order('week_start', { ascending: false }).limit(1)
  const weekStart = week?.[0]?.week_start ? new Date(week[0].week_start) : null
  const thisMonday = new Date()
  const dow = thisMonday.getUTCDay() || 7
  thisMonday.setUTCDate(thisMonday.getUTCDate() - (dow - 1))
  thisMonday.setUTCHours(0, 0, 0, 0)
  if (!weekStart || weekStart < new Date(thisMonday.getTime() - 14 * 864e5)) {
    alerts.push(`listing_weekly.week_start stale: ${weekStart ? weekStart.toISOString().slice(0, 10) : 'none'}`)
  }

  const { count: aiCount } = await db.from('ai_usage').select('id', { count: 'exact', head: true }).gte('created_at', new Date(Date.now() - 864e5).toISOString())
  const aiThreshold = Number(Deno.env.get('AI_USAGE_ALERT_N') || 400)
  if ((aiCount || 0) > aiThreshold) alerts.push(`ai_usage last 24h = ${aiCount} (threshold ${aiThreshold})`)

  const growthAlerts: string[] = []
  const { data: missed, error: missedErr } = await db.rpc('growth_missed_jobs')
  if (missedErr) {
    growthAlerts.push(`growth_missed_jobs unreadable: ${missedErr.message}`)
  } else if (Array.isArray(missed)) {
    for (const row of missed) {
      growthAlerts.push(`job missed: ${row.job_name} (last ok ${row.last_ok || 'never'})`)
    }
  }
  const { data: drop } = await db.rpc('growth_chatgpt_drop')
  if (drop?.dropped) {
    growthAlerts.push(`ChatGPT visitors dropped: ${drop.this_week} this week vs ${drop.last_week} last week`)
  }
  const { data: losses } = await db.rpc('growth_citation_losses')
  if (Array.isArray(losses) && losses.length) {
    growthAlerts.push(`citation lost: ${losses.map((r: { question?: string }) => r.question).join('; ')}`)
  }
  const dayAgo = new Date(Date.now() - 864e5).toISOString()
  const { data: burstRows } = await db.rpc('growth_scoreboard_window', {
    p_from: dayAgo,
    p_to: new Date().toISOString(),
  })
  if (nBurst(burstRows) >= 20) {
    growthAlerts.push(`automated burst: ${nBurst(burstRows)} silent visitors excluded in the last 24h`)
  }

  for (const msg of growthAlerts) {
    const key = msg.slice(0, 120)
    const { data: claimed } = await db.rpc('growth_claim_alert', { p_key: key, p_message: msg, p_hours: 20 })
    if (claimed) alerts.push(msg)
  }

  if (!alerts.length) {
    return new Response(JSON.stringify({ ok: true, alerts: [] }), { headers: { 'Content-Type': 'application/json' } })
  }

  const token = Deno.env.get('FONNTE_API_TOKEN')
  const deviceReady = Deno.env.get('FONNTE_DEVICE_READY') === 'true'
  const envPhones = String(Deno.env.get('RISE_OPS_WA') || '')
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const { data: rpcPhones } = await db.rpc('ssis_ops_wa_targets')
  const fromRpc = (Array.isArray(rpcPhones) ? rpcPhones : [])
    .map((r: { phone?: string }) => r?.phone)
    .filter(Boolean)
  const seen = new Set<string>()
  const targets: string[] = []
  for (const raw of [...envPhones, ...fromRpc]) {
    const t = waTarget(String(raw))
    if (t && !seen.has(t)) {
      seen.add(t)
      targets.push(t)
    }
  }
  let sentN = 0
  if (token && deviceReady && targets.length) {
    const message = 'LarisID ops-watchdog\n' + alerts.join('\n')
    for (const target of targets) {
      const res = await fetch('https://api.fonnte.com/send', {
        method: 'POST',
        headers: { Authorization: token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, message }),
      })
      if (res.ok) sentN += 1
    }
  }
  return new Response(JSON.stringify({
    ok: true,
    alerts,
    sent: sentN > 0,
    sent_n: sentN,
    targets: targets.length,
    device_ready: deviceReady,
  }), { headers: { 'Content-Type': 'application/json' } })
})
