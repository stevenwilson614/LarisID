// Monday growth digest: email + WhatsApp. Service role only.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { jwtRole } from '../_shared/auth.ts'

function waTarget(phone: string): string | null {
  let d = String(phone || '').replace(/[^0-9]/g, '')
  if (!d) return null
  if (d.startsWith('0')) d = '62' + d.slice(1)
  if (d.startsWith('8')) d = '62' + d
  if (!d.startsWith('62') || d.length < 10) return null
  return d
}

function n(v: unknown): number {
  const x = Number(v)
  return Number.isFinite(x) ? x : 0
}

function channelLine(channels: Record<string, { visitors?: number; signins?: number }> | undefined, key: string): string {
  const row = channels?.[key] || {}
  return `${n(row.visitors)} visitors, ${n(row.signins)} signed in`
}

serve(async (req) => {
  if (jwtRole(req) !== 'service_role') {
    return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })
  }
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  try {
    const { data: board, error } = await db.rpc('growth_scoreboard')
    if (error) throw new Error(error.message)
    const { data: drop } = await db.rpc('growth_chatgpt_drop')
    const { data: missed } = await db.rpc('growth_missed_jobs')
    const { data: losses } = await db.rpc('growth_citation_losses')
    const { data: gate } = await db.rpc('growth_riset_gate')
    const { data: jobs } = await db.from('growth_job_runs')
      .select('job_name,ok,detail,ran_at')
      .gte('ran_at', new Date(Date.now() - 8 * 864e5).toISOString())
      .order('ran_at', { ascending: false })
      .limit(40)
    const { data: crawlers } = await db.from('growth_crawler_days')
      .select('day,crawler,fetches')
      .gte('day', new Date(Date.now() - 8 * 864e5).toISOString().slice(0, 10))
    const { data: gscWeeks } = await db.from('growth_gsc_rows').select('week_start')
    const { count: citeCount } = await db.from('growth_citation_checks').select('id', { count: 'exact', head: true })

    const thisWeek = board?.this_week || {}
    const lastWeek = board?.last_week || {}
    const gates = board?.gates || {}
    const idNew = n(thisWeek.id_new)
    const idPrev = n(lastWeek.id_new)
    const signRate = thisWeek.signin_rate
    const waiting: string[] = []
    const gscWeekSet = new Set((gscWeeks || []).map((r: { week_start: string }) => r.week_start))
    if (gscWeekSet.size === 0) waiting.push('Search Console is not connected yet')
    if (!citeCount) waiting.push('ChatGPT citation check has not run yet (needs an OpenAI key)')
    if (Array.isArray(missed) && missed.length) {
      for (const row of missed) waiting.push(`Job missed: ${row.job_name}`)
    }
    const openDraft = 'If the Monday agent opened a comparison-page pull request, it is waiting for your approval.'

    const crawlerTotals: Record<string, number> = {}
    for (const row of crawlers || []) {
      crawlerTotals[row.crawler] = (crawlerTotals[row.crawler] || 0) + n(row.fetches)
    }

    const lines = [
      `LarisID Monday digest — week of ${board?.week_start || ''}`,
      '',
      `Indonesian new app visitors: ${idNew} (last week ${idPrev})`,
      `Sign-ins among them: ${n(thisWeek.id_signins)}` + (signRate != null ? ` (${Math.round(Number(signRate) * 100)}%)` : ''),
      `2x gate: ${idNew} / ${n(gates.x2_week) || 360} a week`,
      `10x gate: ${idNew} / ${n(gates.x10_week) || 1800} a week`,
      `Bursts excluded this week: ${n(thisWeek.bursts_excluded)}`,
      '',
      `Google: ${channelLine(thisWeek.channels, 'google')}`,
      `ChatGPT / AI: ${channelLine(thisWeek.channels, 'chatgpt')}`,
      `Direct: ${channelLine(thisWeek.channels, 'direct')}`,
      `From /riset/: ${n(thisWeek.riset_arrivals)}`,
      `From comparison pages: ${n(thisWeek.comparison_arrivals)}`,
      '',
      drop?.dropped
        ? `ChatGPT visitors dropped: ${n(drop.this_week)} this week vs ${n(drop.last_week)} last week.`
        : `ChatGPT visitors: ${n(drop?.this_week)} this week vs ${n(drop?.last_week)} last week.`,
      Array.isArray(losses) && losses.length
        ? `Citation lost: ${losses.map((r: { question: string }) => r.question).join('; ')}`
        : 'No citation loss recorded against the previous check.',
      `Riset batch: ${gate?.publish ? 'publish' : 'paused'} (${gate?.reason || 'unknown'})`,
      Object.keys(crawlerTotals).length
        ? `Crawler fetches (7 days): ${Object.entries(crawlerTotals).map(([k, v]) => `${k} ${v}`).join(', ')}`
        : 'Crawler roll-up has no rows yet.',
      '',
      'Jobs in the last 8 days:',
      ...(jobs || []).slice(0, 12).map((j: { ran_at: string; job_name: string; ok: boolean; detail?: string }) =>
        `- ${j.ran_at.slice(0, 16)} ${j.job_name} ${j.ok ? 'ok' : 'FAILED'}${j.detail ? ` — ${j.detail}` : ''}`),
      '',
      waiting.length ? `Waiting: ${waiting.join('; ')}` : 'Nothing is blocked on a missing job.',
      openDraft,
      'Read this, then approve or reject the one drafted page. About 15 minutes.',
    ]
    const text = lines.join('\n')
    const html = `<pre style="font-family:sans-serif;white-space:pre-wrap;font-size:14px;line-height:1.45">${text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))}</pre>`

    const mail = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: Deno.env.get('RESEND_FROM_EMAIL') || 'LarisID <steven@larisid.com>',
        to: 'stevenwilson614@gmail.com',
        subject: `[LarisID] Monday traffic: ${idNew} Indonesian visitors`,
        html,
      }),
    })

    const token = Deno.env.get('FONNTE_API_TOKEN')
    const deviceReady = Deno.env.get('FONNTE_DEVICE_READY') === 'true'
    const envPhones = String(Deno.env.get('RISE_OPS_WA') || '')
      .split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean)
    const { data: rpcPhones } = await db.rpc('ssis_ops_wa_targets')
    const fromRpc = (Array.isArray(rpcPhones) ? rpcPhones : [])
      .map((r: { phone?: string }) => r?.phone).filter(Boolean)
    const seen = new Set<string>()
    const targets: string[] = []
    for (const raw of [...envPhones, ...fromRpc]) {
      const t = waTarget(String(raw))
      if (t && !seen.has(t)) { seen.add(t); targets.push(t) }
    }
    let sentN = 0
    if (token && deviceReady && targets.length) {
      for (const target of targets) {
        const res = await fetch('https://api.fonnte.com/send', {
          method: 'POST',
          headers: { Authorization: token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ target, message: text.slice(0, 3500) }),
        })
        if (res.ok) sentN += 1
      }
    }

    await db.rpc('growth_record_job', {
      p_job: 'growth-digest',
      p_ok: mail.ok,
      p_detail: mail.ok ? `email ok, wa ${sentN}` : `email failed ${mail.status}`,
    })

    return new Response(JSON.stringify({
      ok: mail.ok,
      id_new: idNew,
      wa_sent: sentN,
      waiting,
    }), { headers: { 'Content-Type': 'application/json' } })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    try {
      await db.rpc('growth_record_job', { p_job: 'growth-digest', p_ok: false, p_detail: msg })
    } catch (_) { /* heartbeat must not hide the original error */ }
    return new Response(JSON.stringify({ ok: false, error: msg }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })
  }
})
