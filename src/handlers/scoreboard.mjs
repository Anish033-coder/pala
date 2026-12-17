// The public scoreboard: GET / (HTML, Hindi and English) and GET /api/scoreboard (JSON).
// No sign-in. No phone numbers, no coordinates; a first name only with the
// farmer's consent, otherwise "Farmer A".

import { makeDeps, logger } from '../lib/deps.mjs';
import { tally } from '../lib/grade.mjs';
import { isAlert, RULE_VERSION, GAPS } from '../lib/rule.mjs';
import { istDate } from '../lib/time.mjs';

export const handler = async (event, context) => {
  logger.addContext(context);
  const deps = await makeDeps({ messenger: false });
  const data = await buildScoreboard(deps);
  const path = event.rawPath ?? event.path ?? '/';
  if (path.startsWith('/api/')) {
    return { statusCode: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'max-age=60' }, body: JSON.stringify(data) };
  }
  return { statusCode: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'max-age=60' }, body: renderHtml(data) };
};

export async function buildScoreboard(deps) {
  const farmers = await deps.store.listFarmers();
  const byId = new Map(farmers.map((f) => [f.id, f]));
  const nights = (await deps.store.listLiveNights()).map((n) => publicNight(n, byId.get(n.farmerId)));
  const graded = nights.filter((n) => n.v1Level);
  const replayText = await deps.blobs.getText('replays/replay-b.json').catch(() => null);
  return {
    generatedAt: new Date(deps.now()).toISOString(),
    today: istDate(deps.now()),
    rule: { version: RULE_VERSION, gaps: GAPS, gitSha: process.env.GIT_SHA ?? 'local' },
    farmers: farmers.filter((f) => f.status === 'active').length,
    scores: {
      v1: tally(graded, (n) => isAlert(n.v1Level)),
      v0: tally(graded, (n) => isAlert(n.v0Level)),
      baseline2m: tally(graded, (n) => n.baselineFlagged),
    },
    nights,
    replay: replayText ? JSON.parse(replayText) : null,
  };
}

function publicNight(n, farmer) {
  const named = farmer?.consentMedia && farmer?.name;
  return {
    date: n.date,
    farmer: named ? farmer.name : `Farmer ${n.label ?? '?'}`,
    village: n.village ?? null,
    district: n.district ?? null,
    low2m: n.forecast?.summary?.low2m ?? null,
    meanCloud: n.forecast?.summary?.meanCloud ?? null,
    meanWindKmh: n.forecast?.summary?.meanWindKmh ?? null,
    source: n.forecast?.source ?? null,
    stale: Boolean(n.forecast?.stale),
    v1Level: n.v1?.level ?? null,
    leaf: n.v1?.leaf ?? null,
    v0Level: n.v0?.level ?? null,
    baselineFlagged: Boolean(n.baseline?.flagged),
    tap: n.tap?.choice ?? null,
    answer: n.answer ?? n.morning?.answer ?? null,
    outcome: n.outcome ?? null,
    outcomes: n.outcomes ?? null,
    messages: (n.messages ?? []).map((m) => ({ kind: m.kind, at: m.at, hi: m.hi, en: m.en, via: m.via })),
  };
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const LEVEL = { HIGH: 'HIGH · ज़्यादा', MEDIUM: 'MEDIUM · मध्यम', LOW: 'LOW · कम' };
const OUTCOME = {
  hit: 'hit · सही चेतावनी',
  miss: 'miss · चूक',
  false_alarm: 'false alarm · बेवजह चेतावनी',
  correct_all_clear: 'correct all-clear · सही',
  unknown: 'unknown · जवाब नहीं',
};
const ANSWER = { yes: 'frost seen · पाला दिखा', no: 'no frost · नहीं दिखा', unsure: 'not sure · पता नहीं' };

function scoreRow(name, t) {
  return `<tr><th>${esc(name)}</th><td>${t.hit}</td><td>${t.miss}</td><td>${t.false_alarm}</td><td>${t.correct_all_clear}</td><td>${t.unknown}</td><td><b>${t.graded}</b></td></tr>`;
}

export function renderHtml(d) {
  const tonight = d.nights.filter((n) => n.date === d.today);
  const tonightRows = tonight.length
    ? tonight
        .map(
          (n) => `<tr><td>${esc(n.farmer)}${n.village ? `, ${esc(n.village)}` : ''}</td>
<td><span class="lvl ${esc(n.v1Level)}">${esc(LEVEL[n.v1Level] ?? '—')}</span></td>
<td>${esc(n.leaf)} °C</td><td>${esc(n.low2m)} °C</td>
<td>${esc(n.meanCloud)} % · ${esc(n.meanWindKmh)} km/h</td>
<td>${esc(n.source)}${n.stale ? ' (cached)' : ''}</td></tr>`,
        )
        .join('')
    : '<tr><td colspan="6">Tonight is assessed at 4 PM IST · आज रात का आकलन शाम 4 बजे</td></tr>';

  const nightRows = d.nights.length
    ? d.nights
        .map(
          (n) => `<tr><td>${esc(n.date)}</td><td>${esc(n.farmer)}${n.village ? `, ${esc(n.village)}` : ''}</td>
<td><span class="lvl ${esc(n.v1Level)}">${esc(n.v1Level ?? '—')}</span></td><td>${esc(n.v0Level ?? '—')}</td>
<td>${esc(n.low2m)} °C</td><td>${esc(ANSWER[n.answer] ?? '—')}</td>
<td><span class="out ${esc(n.outcome)}">${esc(OUTCOME[n.outcome] ?? 'waiting · इंतज़ार')}</span></td></tr>
${
  n.messages.length
    ? `<tr class="msgs"><td></td><td colspan="6"><details><summary>Messages sent · भेजे गए संदेश (${n.messages.length})</summary>${n.messages
        .map((m) => `<div class="msg"><div class="k">${esc(m.kind)} · ${esc(m.at?.slice(11, 16))} UTC</div><div class="hi" lang="hi">${esc(m.hi)}</div><div class="en">${esc(m.en)}</div></div>`)
        .join('')}</details></td></tr>`
    : ''
}`,
        )
        .join('')
    : '<tr><td colspan="7">No nights yet · अभी कोई रात नहीं</td></tr>';

  const replay = d.replay
    ? `<p>${esc(d.replay.title ?? 'Replay B')}: ${esc(d.replay.summary ?? '')}</p><table><tr><th>Rule</th><th>hits</th><th>misses</th><th>false alarms</th><th>correct all-clears</th><th>unknown</th><th>graded n</th></tr>${['v1', 'v0', 'baseline2m']
        .filter((k) => d.replay.scores?.[k])
        .map((k) => scoreRow(k, d.replay.scores[k]))
        .join('')}</table>`
    : '<p class="muted">Replay B (every night of Dec 2025–Feb 2026, day-ahead forecasts against reported lows) appears here when it has run.</p>';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pala · पाला — frost alert scoreboard</title>
<style>
:root{--ink:#14213d;--muted:#5c677d;--line:#e3e7ee;--bg:#fbfaf7;--high:#b42318;--med:#b54708;--low:#027a48}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI","Noto Sans Devanagari",sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:980px;margin:0 auto;padding:24px 16px 64px}h1{font-size:28px;margin:0 0 4px}h2{font-size:19px;margin:32px 0 8px}
.lead{color:var(--muted);margin:0 0 8px}table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:8px;overflow:hidden;font-size:14px}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{background:#f3f5f9;font-weight:600}
.lvl{font-weight:700}.lvl.HIGH{color:var(--high)}.lvl.MEDIUM{color:var(--med)}.lvl.LOW{color:var(--low)}
.out.hit,.out.correct_all_clear{color:var(--low)}.out.miss,.out.false_alarm{color:var(--high)}.muted{color:var(--muted)}
.msg{border-left:3px solid var(--line);padding:4px 10px;margin:8px 0}.msg .k{font-size:12px;color:var(--muted)}.msg .hi{font-size:15px}.msg .en{font-size:13px;color:var(--muted)}
tr.msgs td{background:#fcfcfd}details summary{cursor:pointer;color:var(--muted)}footer{margin-top:40px;font-size:13px;color:var(--muted)}
.wrap{overflow-x:auto}code{font-size:13px}
</style></head><body><main>
<h1>Pala · पाला</h1>
<p class="lead">A WhatsApp frost alert for mustard farmers in Rajasthan. At 5 PM it says whether tonight's frost risk is worth a light evening irrigation; at 8 AM it asks “आज सुबह खेत में पाला दिखा?” and grades itself here.</p>
<p class="lead" lang="hi">शाम 5 बजे पाले की चेतावनी, सुबह 8 बजे सवाल, और हर रात का हिसाब यहाँ।</p>
<p class="muted">${d.farmers} farmers in the pilot · updated ${esc(d.generatedAt.slice(0, 16).replace('T', ' '))} UTC</p>

<h2>Tonight · आज रात (${esc(d.today)})</h2>
<div class="wrap"><table><tr><th>Field</th><th>Risk (rule ${esc(d.rule.version)})</th><th>Leaf estimate</th><th>2 m forecast low</th><th>Cloud · wind</th><th>Forecast</th></tr>${tonightRows}</table></div>

<h2>Score · हिसाब</h2>
<p class="muted">Graded by the farmers' own morning answers. “Unknown” means no clear answer: it is left out, never guessed. v0 and the plain “2 m low ≤ 2 °C” reading are scored on the same nights for comparison.</p>
<div class="wrap"><table><tr><th>Rule</th><th>hits</th><th>misses</th><th>false alarms</th><th>correct all-clears</th><th>unknown</th><th>graded n</th></tr>
${scoreRow(`Pala ${d.rule.version} (live)`, d.scores.v1)}${scoreRow('Pala v0 (baseline)', d.scores.v0)}${scoreRow('2 m low ≤ 2 °C', d.scores.baseline2m)}</table></div>

<h2>Nights · हर रात</h2>
<div class="wrap"><table><tr><th>Night</th><th>Field</th><th>v1</th><th>v0</th><th>2 m low</th><th>Morning answer</th><th>Grade (v1)</th></tr>${nightRows}</table></div>

<h2>Replay · पिछली सर्दी</h2>${replay}

<h2>How it works</h2>
<p>EventBridge Scheduler starts one Step Functions workflow per farmer at 4 PM IST. Pala saves the raw forecast to S3, applies the rule in code (leaf = 2 m low − gap; gap ${esc(d.rule.gaps.v1.clearCalm)} °C on clear, calm nights), messages the farmer on WhatsApp at 5 PM, waits for the tap, sends a Hindi voice note made with Amazon Polly, asks the morning question at 8 AM and grades the night. <a href="https://github.com/Anish033-coder/pala">Code and research</a>.</p>

<h2>Limits</h2>
<p>A handful of farmers and nights: read every number with its n. The rule was fitted on nine frost mornings at one cold-spot research station (ARS Fatehpur). This pilot week may bring few frost nights.</p>

<footer>Weather data by <a href="https://open-meteo.com/">Open-Meteo.com</a> (CC BY 4.0) and <a href="https://api.met.no/">MET Norway</a> (CC BY 4.0). Advice is IMD's; crop questions: Kisan Call Centre 1800-180-1551. Rule ${esc(d.rule.version)} · commit <code>${esc(d.rule.gitSha.slice(0, 7))}</code>.</footer>
</main></body></html>`;
}
