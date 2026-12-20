// The public scoreboard: GET / (HTML, Hindi and English) and GET /api/scoreboard (JSON).
// No sign-in. No phone numbers, chat ids or coordinates; a first name only with the
// participant's consent, otherwise "Participant B".
//
// Three kinds of evidence, kept apart because they are worth different amounts:
//   live     the late pilot: Pala's own runs, graded by the participant's answer to the 8 AM question (DynamoDB)
//   reports  farmers asked by phone afterwards about mornings this week (S3 evidence/*.json)
//   replay   last winter, day-ahead forecasts against reported lows (S3 replays/replay-b.json)

import { makeDeps, logger } from '../lib/deps.mjs';
import { tally, outcome } from '../lib/grade.mjs';
import { isAlert, RULE_VERSION, GAPS } from '../lib/rule.mjs';
import { istDate, addDays } from '../lib/time.mjs';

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

/** The night that is running or most recent: a night starts on its date's evening, and is assessed from 4 PM IST. */
export function currentNightDate(nowMs) {
  const today = istDate(nowMs);
  const istHour = new Date(nowMs + 5.5 * 3600_000).getUTCHours();
  return istHour < 16 ? addDays(today, -1) : today;
}

async function readJson(deps, key) {
  const text = await deps.blobs.getText(key).catch(() => null);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function buildScoreboard(deps) {
  const farmers = await deps.store.listFarmers();
  const byId = new Map(farmers.map((f) => [f.id, f]));
  const nights = (await deps.store.listLiveNights())
    .map((n) => publicNight(n, byId.get(n.farmerId)))
    .sort((a, b) => (a.date === b.date ? a.who.localeCompare(b.who) : b.date.localeCompare(a.date)));
  const nightDate = currentNightDate(deps.now());
  const assessed = nights.filter((n) => n.v1Level);
  const answered = assessed.filter((n) => n.answer === 'yes' || n.answer === 'no');

  const [predictions, reportRows, replay] = await Promise.all([
    readJson(deps, 'evidence/predictions.json'),
    readJson(deps, 'evidence/farmer-reports.json'),
    readJson(deps, 'replays/replay-b.json'),
  ]);

  return {
    generatedAt: new Date(deps.now()).toISOString(),
    today: istDate(deps.now()),
    nightDate,
    rule: { version: RULE_VERSION, gaps: GAPS, gitSha: process.env.GIT_SHA ?? 'local' },
    pilot: { participants: farmers.filter((f) => f.status === 'active').length },
    tonight: nights.filter((n) => n.date === nightDate),
    live: {
      nights,
      scores: {
        v1: tally(assessed, (n) => isAlert(n.v1Level)),
        v0: tally(assessed, (n) => isAlert(n.v0Level)),
        baseline2m: tally(assessed, (n) => n.baselineFlagged),
      },
      participantMornings: assessed.length,
      answered: answered.length,
      distinctMornings: new Set(answered.map((n) => n.date)).size,
    },
    reports: Array.isArray(reportRows) ? buildReports(reportRows, Array.isArray(predictions) ? predictions : []) : null,
    predictions: Array.isArray(predictions) ? predictions : [],
    replay,
  };
}

function publicNight(n, farmer) {
  const label = `Participant ${n.label ?? '?'}`;
  const named = farmer?.consentMedia && farmer?.name;
  const who = named ? farmer.name : label;
  // A name in a message body stays private unless the participant agreed to be named.
  const scrub = (text) => (farmer?.name && !named ? String(text ?? '').replaceAll(farmer.name, label) : text);
  const messages = (n.messages ?? []).map((m) => ({ kind: m.kind, at: m.at, hi: scrub(m.hi), en: scrub(m.en), via: m.via }));
  const first = messages.find((m) => m.kind === 'alert' || m.kind === 'status');
  const s = n.forecast?.summary ?? {};
  return {
    date: n.date,
    who,
    village: n.village ?? null,
    district: n.district ?? null,
    low2m: s.low2m ?? null,
    meanCloud: s.meanCloud ?? null,
    meanWindKmh: s.meanWindKmh ?? null,
    source: n.forecast?.source ?? null,
    fetchedAt: n.forecast?.fetchedAt ?? null,
    stale: Boolean(n.forecast?.stale),
    v1Level: n.v1?.level ?? null,
    leaf: n.v1?.leaf ?? null,
    gap: n.v1?.gap ?? (s.low2m != null && n.v1?.leaf != null ? Math.round((s.low2m - n.v1.leaf) * 10) / 10 : null),
    clear: n.v1?.clear ?? null,
    calm: n.v1?.calm ?? null,
    v0Level: n.v0?.level ?? null,
    baselineFlagged: Boolean(n.baseline?.flagged),
    tap: n.tap?.choice ?? null,
    answer: n.answer ?? n.morning?.answer ?? null,
    outcome: n.outcome ?? null,
    outcomes: n.outcomes ?? null,
    sentAt: first?.at ?? null,
    messages,
  };
}

const ANSWER_OF = { yes: 'yes', no: 'no', unsure: 'unsure', 'हाँ': 'yes', 'नहीं': 'no', 'पता नहीं': 'unsure' };

/** Join phone reports to the prediction written down before that morning, and grade where both exist. */
export function buildReports(rows, predictions) {
  const byMorning = new Map(predictions.map((p) => [p.morning, p]));
  const reports = rows.map((r) => {
    const answer = ANSWER_OF[r.answer] ?? 'unsure';
    const p = byMorning.get(r.morning) ?? null;
    const graded = Boolean(p) && (answer === 'yes' || answer === 'no');
    return {
      farmer: r.farmer,
      morning: r.morning,
      answer,
      amount: answer === 'yes' && AMOUNT[r.amount] ? r.amount : null,
      words: r.wordsOk ? (r.words ?? null) : null,
      askedAt: r.askedAt ?? null,
      prediction: p,
      outcomes: graded
        ? { v1: outcome(isAlert(p.v1), answer), v0: outcome(isAlert(p.v0), answer), baseline2m: outcome(Boolean(p.baseline2m), answer) }
        : null,
    };
  });
  const graded = reports.filter((r) => r.outcomes);
  const count = (rule) => {
    const t = { hit: 0, miss: 0, false_alarm: 0, correct_all_clear: 0, unknown: reports.length - graded.length, graded: graded.length };
    for (const r of graded) t[r.outcomes[rule]] += 1;
    return t;
  };
  return {
    reports,
    farmers: new Set(reports.map((r) => r.farmer)).size,
    mornings: new Set(reports.map((r) => r.morning)).size,
    gradedReports: graded.length,
    gradedMornings: new Set(graded.map((r) => r.morning)).size,
    scores: { v1: count('v1'), v0: count('v0'), baseline2m: count('baseline2m') },
  };
}

// ---------- HTML ----------

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (v, digits = 1) => (v === null || v === undefined || Number.isNaN(Number(v)) ? '–' : Number(v).toFixed(digits));

const LEVEL = { HIGH: ['High risk', 'ज़्यादा ख़तरा'], MEDIUM: ['Medium risk', 'मध्यम ख़तरा'], LOW: ['Low risk', 'कम ख़तरा'] };
const ANSWER = { yes: 'Frost seen (पाला दिखा)', no: 'No frost (नहीं दिखा)', unsure: 'Not sure (पता नहीं)' };
const AMOUNT = { 'a little': 'a little (थोड़ा)', moderate: 'moderate (मध्यम)', 'a lot': 'a lot (बहुत)' };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const RESULT = {
  hit: ['caught', 'good'],
  correct_all_clear: ['right all-clear', 'good'],
  miss: ['missed', 'bad'],
  false_alarm: ['false alarm', 'bad'],
  unknown: ['no answer yet', 'quiet'],
};
const RULE_NAME = { v1: 'Pala v1 (live rule)', v0: 'Pala v0 (first rule)', baseline2m: '2 m forecast ≤ 2 °C' };

const IST = (iso) => (iso ? new Date(Date.parse(iso) + 5.5 * 3600_000).toISOString().slice(11, 16) : null);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (date) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
const nightName = (date) => `${day(date)} to ${day(addDays(date, 1))}`;

function levelTag(level) {
  const l = LEVEL[level];
  return l ? `<span class="lvl lvl-${esc(level)}">${l[0]} <span lang="hi">(${l[1]})</span></span>` : '<span class="quiet">not assessed</span>';
}

function resultTag(o) {
  const [text, tone] = RESULT[o] ?? RESULT.unknown;
  return `<span class="res res-${tone}">${text}</span>`;
}

/** Tonight's idea in one picture: the 2 m forecast low, the leaf estimate, the gap, and the frost line. */
function thermometer(n) {
  if (n.low2m === null || n.leaf === null) return '';
  const lo = Math.min(-4, Math.floor(n.leaf) - 2);
  const hi = Math.max(16, Math.ceil(n.low2m) + 2);
  const W = 640;
  const pad = 28;
  const x = (t) => pad + ((t - lo) / (hi - lo)) * (W - 2 * pad);
  const sky = [n.clear ? 'clear' : 'cloudy', n.calm ? 'calm' : 'breezy'].join(' and ');
  const label = `2 m forecast low ${num(n.low2m)} °C; leaf estimate ${num(n.leaf)} °C; gap ${num(n.gap)} °C on a ${sky} night; frost line at 0 °C.`;
  const ticks = [];
  for (let t = Math.ceil(lo / 4) * 4; t <= hi; t += 4) {
    ticks.push(`<line x1="${x(t)}" x2="${x(t)}" y1="80" y2="86" class="tick"/><text x="${x(t)}" y="104" class="tl">${t}°</text>`);
  }
  // Labels sit above their dots; when the two dots are close, the leaf label moves up a line.
  const close = Math.abs(x(n.low2m) - x(n.leaf)) < 130;
  return `<svg class="thermo" viewBox="0 0 ${W} 112" role="img" aria-label="${esc(label)}">
<rect x="${pad}" y="62" width="${Math.max(0, x(0) - pad)}" height="18" class="frostzone"/>
<text x="${pad + 6}" y="76" class="zl">frost</text>
<line x1="${pad}" x2="${W - pad}" y1="80" y2="80" class="axis"/>${ticks.join('')}
<line x1="${x(0)}" x2="${x(0)}" y1="58" y2="86" class="zero"/>
<line x1="${x(n.leaf)}" x2="${x(n.low2m)}" y1="71" y2="71" class="gapline"/>
<circle cx="${x(n.low2m)}" cy="71" r="7" class="dot2m"/>
<circle cx="${x(n.leaf)}" cy="71" r="7" class="dotleaf"/>
<text x="${x(n.low2m)}" y="52" class="pl" text-anchor="middle">2 m ${num(n.low2m)}°</text>
<text x="${x(n.leaf)}" y="${close ? 25 : 52}" class="pl leaf" text-anchor="middle">leaf ${num(n.leaf)}°</text>
</svg>`;
}

function tonightBlock(d) {
  if (!d.tonight.length) {
    return `<p class="note">Tonight's check runs at 4 PM IST. Night of ${esc(nightName(d.nightDate))}: nothing assessed yet.</p>`;
  }
  return d.tonight
    .map((n) => {
      const sky = n.clear === null ? '' : `${n.clear ? 'Clear' : 'Cloudy'} and ${n.calm ? 'calm' : 'breezy'}: Pala subtracts ${num(n.gap)} °C.`;
      const sent = n.sentAt ? `Message sent at ${esc(IST(n.sentAt))} IST.` : '';
      const fetched = n.fetchedAt ? ` Forecast fetched at ${esc(IST(n.fetchedAt))} IST from ${esc(n.source ?? 'the model')}${n.stale ? ' (cached copy)' : ''}.` : '';
      return `<article class="field">
<header><h3>${esc(n.who)}${n.village ? `, ${esc(n.village)}` : ''}</h3>${levelTag(n.v1Level)}</header>
${thermometer(n)}
<p class="small">${esc(sky)} ${sent}${fetched}</p>
</article>`;
    })
    .join('');
}

function scoreTable(caption, scores, extraNote = '') {
  const row = (k) => {
    const t = scores[k];
    if (!t) return '';
    return `<tr><th scope="row">${esc(RULE_NAME[k])}</th><td>${t.hit}</td><td>${t.miss}</td><td>${t.false_alarm}</td><td>${t.correct_all_clear}</td><td>${t.unknown}</td></tr>`;
  };
  return `<div class="wrap"><table><caption>${esc(caption)}${extraNote ? ` <span class="quiet">${esc(extraNote)}</span>` : ''}</caption>
<thead><tr><th scope="col">Rule</th><th scope="col">Frost caught</th><th scope="col">Frost missed</th><th scope="col">False alarms</th><th scope="col">Right all-clears</th><th scope="col">Unknown</th></tr></thead>
<tbody>${row('v1')}${row('v0')}${row('baseline2m')}</tbody></table></div>`;
}

function liveBlock(d) {
  const L = d.live;
  const rows = L.nights.length
    ? L.nights
        .map(
          (n) => `<tr><td>${esc(nightName(n.date))}</td><td>${esc(n.who)}</td><td>${levelTag(n.v1Level)}</td><td>${esc(LEVEL[n.v0Level]?.[0] ?? '–')}</td>
<td>${num(n.low2m)} °C${n.baselineFlagged ? ' (flags frost)' : ''}</td><td>${esc(ANSWER[n.answer] ?? 'Waiting for 8 AM')}</td><td>${resultTag(n.outcome)}</td></tr>
${
  n.messages.length
    ? `<tr class="msgs"><td colspan="7"><details><summary>${n.messages.length === 1 ? 'The message' : `The ${n.messages.length} messages`} Pala sent ${esc(n.who)}</summary>${n.messages
        .map(
          (m) =>
            `<div class="msg"><div class="small quiet">${esc(m.kind)}, ${esc(IST(m.at) ?? '')} IST${m.via === 'undelivered' ? ', not delivered' : ''}</div><div lang="hi">${esc(m.hi)}</div><div class="small quiet">${esc(m.en)}</div></div>`,
        )
        .join('')}</details></td></tr>`
    : ''
}`,
        )
        .join('')
    : '<tr><td colspan="7">No live nights yet.</td></tr>';
  return `<p class="count">${d.pilot.participants} participants, ${L.participantMornings} participant-nights, ${L.answered} answered, ${L.distinctMornings} distinct ${L.distinctMornings === 1 ? 'morning' : 'mornings'}.</p>
<div class="wrap"><table><caption>Every live night, newest first</caption>
<thead><tr><th scope="col">Night</th><th scope="col">Who</th><th scope="col">Pala v1</th><th scope="col">v0</th><th scope="col">2 m forecast low</th><th scope="col">Morning answer</th><th scope="col">Result for v1</th></tr></thead>
<tbody>${rows}</tbody></table></div>
${scoreTable('Graded by the participants’ own answers to the 8 AM question', L.scores)}`;
}

function reportsBlock(d) {
  const R = d.reports;
  const pre = d.predictions.length
    ? `<div class="wrap"><table><caption>Predictions written down before each morning</caption>
<thead><tr><th scope="col">Morning</th><th scope="col">Written</th><th scope="col">2 m forecast low</th><th scope="col">Pala v1</th><th scope="col">v0</th><th scope="col">What the Fatehpur station reported</th></tr></thead>
<tbody>${d.predictions
        .map(
          (p) => `<tr><td>${esc(day(p.morning))}</td><td>${esc(p.madeAt ?? '')}</td><td>${num(p.low2m)} °C, ${esc(p.sky ?? '')}</td><td>${levelTag(p.v1)}</td><td>${esc(LEVEL[p.v0]?.[0] ?? '–')}</td><td>${esc(p.station ?? '')}</td></tr>`,
        )
        .join('')}</tbody></table></div>`
    : '';
  if (!R) {
    return `${pre}<p class="note">Farmers are being called on 20 Dec about the mornings of 17 to 20 Dec. Their answers appear here as they come in.</p>`;
  }
  const rows = R.reports
    .map(
      (r) => `<tr><td>${esc(day(r.morning))}</td><td>${esc(r.farmer)}</td><td>${esc(ANSWER[r.answer])}${r.amount ? `, ${esc(AMOUNT[r.amount])}` : ''}</td><td>${r.words ? `<q lang="hi">${esc(r.words)}</q>` : '<span class="quiet">–</span>'}</td><td>${
        r.outcomes ? resultTag(r.outcomes.v1) : '<span class="quiet">no prediction for this morning</span>'
      }</td></tr>`,
    )
    .join('');
  return `<p class="count">${plural(R.reports.length, 'report', 'reports')} from ${plural(R.farmers, 'farmer', 'farmers')} about ${plural(R.mornings, 'morning', 'mornings')}; ${R.gradedReports} could be graded, covering ${plural(R.gradedMornings, 'distinct morning', 'distinct mornings')}.</p>
${pre}
<div class="wrap"><table><caption>What each farmer said</caption>
<thead><tr><th scope="col">Morning</th><th scope="col">Farmer</th><th scope="col">Answer</th><th scope="col">In their words (with permission)</th><th scope="col">Result for v1</th></tr></thead>
<tbody>${rows}</tbody></table></div>
${scoreTable('Phone reports graded against the predictions above', R.scores, 'Neighbours share the same weather, so distinct mornings matter more than the number of reports.')}`;
}

function fateBar(name, f, scale) {
  if (!f) return '';
  const parts = [
    ['frost', f.frost, 'frost: a reading of 2 °C or less, or ice seen'],
    ['nofrost', f.noFrost, 'no frost: a reading of 4 °C or more'],
    ['floor', f.floor ?? 0, "no frost by IMD's national floor only (weaker)"],
    ['between', f.between, 'a reading between 2 and 4 °C: unknown'],
    ['setv1', f.setV1, 'used to set v1'],
    ['none', f.noReport, 'no report'],
  ];
  const segs = parts
    .filter(([, c]) => c > 0)
    .map(([k, c, t]) => `<span class="seg seg-${k}" style="width:${(c / Math.max(1, f.alerts)) * 100}%" title="${esc(`${c}: ${t}`)}">${c}</span>`)
    .join('');
  return `<div class="fate"><div class="fate-name">${esc(RULE_NAME[name])}<span class="quiet"> ${f.alerts} ${f.alerts === 1 ? 'alert' : 'alerts'}</span></div>
<div class="fate-track"><div class="fate-bar" style="width:${(f.alerts / scale) * 100}%">${segs}</div></div></div>`;
}

function replayBlock(d) {
  const r = d.replay;
  if (!r) return '<p class="note">The replay of last winter appears here once its results are uploaded.</p>';
  const g = r.scores?.groundFrost;
  const s = r.scores?.strict;
  const seen = r.scores?.frostSeen;
  const gf = r.scoresWithFloors?.groundFrost;
  const f = r.alertFates ?? {};
  const scale = Math.max(1, f.v1?.alerts ?? 1, f.v0?.alerts ?? 1);
  const rep = r.reported ?? {};
  const noReading = (f.v1?.noReport ?? 0) + (f.v1?.floor ?? 0);
  return `<p class="count">${r.alertCounts?.nights ?? '–'} nights; ${rep.readings ?? '–'} have a sourced reading at Fatehpur, and ${rep.training ?? 0} more helped set v1 and are scored apart.</p>
<p>Where each rule's alerts went. Most alert nights have no reading at Fatehpur at all (${noReading} of v1's ${f.v1?.alerts ?? '–'}), so the number of alerts says nothing about accuracy.</p>
<div class="fates">${fateBar('v1', f.v1, scale)}${fateBar('v0', f.v0, scale)}${fateBar('baseline2m', f.baseline2m, scale)}</div>
<ul class="legend"><li><span class="key seg-frost"></span>frost: a reading of 2 °C or less, or ice seen</li><li><span class="key seg-nofrost"></span>no frost: a reading of 4 °C or more</li><li><span class="key seg-floor"></span>no frost by IMD's floor only (weaker)</li><li><span class="key seg-between"></span>2 to 4 °C: unknown</li><li><span class="key seg-setv1"></span>used to set v1</li><li><span class="key seg-none"></span>no report</li></ul>
${g ? scoreTable('Graded on readings at Fatehpur: frost means 2 °C or less, no frost means 4 °C or more', g) : ''}
${s ? `<p class="small">Strictly, counting only readings at or below 0 °C as frost: v1 caught ${s.v1.hit} of ${s.v1.hit + s.v1.miss}, v0 ${s.v0.hit} of ${s.v0.hit + s.v0.miss}, the 2 m forecast ${s.baseline2m.hit} of ${s.baseline2m.hit + s.baseline2m.miss}. False alarms are the same as above.</p>` : ''}
${seen ? `<p class="small">Mornings when a reporter saw ice or frozen dew on the fields: v1 caught ${seen.v1.hit} of ${seen.v1.graded}, v0 ${seen.v0.hit} of ${seen.v0.graded}, the 2 m forecast ${seen.baseline2m.hit} of ${seen.baseline2m.graded}.</p>` : ''}
${gf ? `<p class="small">Adding ${rep.floors ?? '–'} frost-free mornings from IMD's national bulletins, which are weaker evidence because Fatehpur is not always in IMD's list: v1 raised ${gf.v1.false_alarm} false alarms on ${gf.v1.false_alarm + gf.v1.correct_all_clear} frost-free mornings, v0 ${gf.v0.false_alarm}, the 2 m forecast ${gf.baseline2m.false_alarm}.</p>` : ''}
${Array.isArray(r.limitations) ? `<details class="limits"><summary>What this replay cannot tell you</summary><ul>${r.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></details>` : ''}
<p class="small quiet">Forecasts: ${esc(r.forecastSource ?? '')}. Every reading and its source is in <a href="https://github.com/Anish033-coder/pala/blob/main/data/replay-b/ground-truth.csv">ground-truth.csv</a>.</p>`;
}

export function renderHtml(d) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pala पाला: frost alerts that grade themselves</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Mukta:wght@400;600;800&display=swap" rel="stylesheet">
<style>
:root{--ink:#172238;--muted:#55657a;--bg:#eef3f4;--paper:#fff;--line:#d5dee2;--frost:#4f8fb5;--ice:#cfe3ee;--sarson:#c99a06;--earth:#8c6b4a;--sand:#e6d7c1;--high:#a3271f;--med:#a15c00;--low:#2f6f55}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.55 Mukta,"Noto Sans Devanagari",system-ui,sans-serif}
main{max-width:980px;margin:0 auto;padding:28px 18px 72px}
.text{max-width:46rem}
h1{font-size:44px;line-height:1.05;font-weight:800;margin:0}
h1 span{font-weight:400;color:var(--sarson)}
.claim{font-size:23px;line-height:1.3;margin:10px 0 2px;max-width:34rem}
.claim-hi{font-size:19px;color:var(--muted);margin:0 0 6px}
h2{font-size:27px;line-height:1.2;margin:48px 0 4px;font-weight:800}
h2 + .what{margin-top:0}
.what{color:var(--muted);max-width:46rem;margin:4px 0 14px}
h3{font-size:19px;margin:0;font-weight:600}
a{color:var(--ink);text-decoration-color:var(--frost);text-underline-offset:3px}
a:focus-visible,summary:focus-visible{outline:3px solid var(--frost);outline-offset:2px}
.updated{font-size:14px;color:var(--muted);margin:0}
.field{background:var(--paper);border:1px solid var(--line);border-left:6px solid var(--frost);padding:14px 16px 10px;margin:14px 0}
.field header{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:baseline;justify-content:space-between}
.thermo{width:100%;height:auto;display:block;margin:6px 0 0}
.thermo .axis{stroke:var(--ink);stroke-width:1.5}.thermo .tick{stroke:var(--ink)}
.thermo .tl{font-size:13px;fill:var(--muted);text-anchor:middle}
.thermo .frostzone{fill:var(--ice)}.thermo .zero{stroke:var(--frost);stroke-width:2;stroke-dasharray:3 3}
.thermo .zl{font-size:13px;fill:var(--frost)}
.thermo .gapline{stroke:var(--muted);stroke-width:3}
.thermo .dot2m{fill:var(--ink)}.thermo .dotleaf{fill:var(--frost);stroke:#fff;stroke-width:2}
.thermo .pl{font-size:15px;font-weight:600;fill:var(--ink)}.thermo .pl.leaf{fill:var(--frost)}
.lvl{font-weight:800}.lvl-HIGH{color:var(--high)}.lvl-MEDIUM{color:var(--med)}.lvl-LOW{color:var(--low)}
.res{font-weight:600}.res-good{color:var(--low)}.res-bad{color:var(--high)}.res-quiet,.quiet{color:var(--muted)}
.count{font-size:20px;font-weight:600;margin:6px 0 12px}
.note{background:var(--paper);border:1px dashed var(--line);padding:12px 14px}
.tour{background:var(--paper);border:1px solid var(--line);border-left:6px solid var(--sarson);padding:12px 18px 10px;margin:22px 0 0;max-width:46rem}
.tour-title{font-weight:800;font-size:18px;margin:0 0 4px}
.tour ol{margin:0;padding-left:22px}.tour li{margin:5px 0}.tour li::marker{color:var(--muted);font-weight:600}
.small{font-size:15px}
.wrap{overflow-x:auto;margin:12px 0 18px}
table{width:100%;border-collapse:collapse;background:var(--paper);font-size:15px;font-variant-numeric:tabular-nums}
caption{text-align:left;font-weight:600;padding:0 0 6px;font-size:16px}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
thead th{border-bottom:2px solid var(--ink);font-weight:600;white-space:nowrap}
tbody th{font-weight:600;white-space:nowrap}
tr.msgs td{background:#f7fafb}
details summary{cursor:pointer;color:var(--muted)}
.msg{border-left:3px solid var(--ice);padding:4px 10px;margin:8px 0;max-width:40rem}
q{quotes:"“" "”"}
.fates{margin:10px 0 4px}
.fate{display:grid;grid-template-columns:minmax(150px,220px) 1fr;gap:10px;align-items:center;margin:8px 0}
.fate-name{font-weight:600;font-size:15px}
.fate-track{background:transparent}
.fate-bar{display:flex;height:26px;min-width:2px}
.seg{display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;color:var(--ink);overflow:hidden;white-space:nowrap}
.seg-frost{background:var(--frost);color:#fff}.seg-nofrost{background:var(--earth);color:#fff}.seg-between{background:var(--sand)}
.seg-floor{background:repeating-linear-gradient(135deg,var(--earth) 0 3px,var(--sand) 3px 7px);color:var(--ink)}.seg-setv1{background:repeating-linear-gradient(135deg,var(--line) 0 4px,#fff 4px 8px)}.seg-none{background:#fff;box-shadow:inset 0 0 0 1px var(--line)}
.legend{list-style:none;padding:0;margin:6px 0 14px;display:flex;flex-wrap:wrap;gap:6px 18px;font-size:14px;color:var(--muted)}
.key{display:inline-block;width:14px;height:14px;vertical-align:-2px;margin-right:6px}
.limits{margin:10px 0}
.how{max-width:46rem;padding-left:20px}.how li{margin:4px 0}
footer{margin-top:56px;padding-top:14px;border-top:1px solid var(--line);font-size:14px;color:var(--muted);max-width:46rem}
@media (max-width:560px){h1{font-size:36px}.claim{font-size:20px}h2{font-size:23px}.fate{grid-template-columns:1fr}.thermo .pl{font-size:27px}.thermo .tl{font-size:22px}.thermo .zl{font-size:21px}.thermo circle{r:11px}}
</style></head><body><main>

<header class="text">
<h1>Pala <span lang="hi">पाला</span></h1>
<p class="claim">Frost forms on the mustard leaf before the thermometer says it will.</p>
<p class="claim-hi" lang="hi">थर्मामीटर से पहले पत्ते पर पाला जमता है।</p>
<p>Weather forecasts give the air temperature 2 m above the ground. On clear, calm nights the leaves get colder than that. Pala subtracts the difference, warns the farmer in Hindi in the evening, asks at 8 AM whether there was frost, and grades itself here.</p>
<p class="updated">Updated ${esc(IST(d.generatedAt))} IST, ${esc(day(d.today))}. Rule ${esc(d.rule.version)}, frozen on 16 Dec 2026.</p>
</header>

<nav class="tour" aria-labelledby="tour-title">
<p class="tour-title" id="tour-title">Pala in 30 seconds</p>
<ol>
<li><a href="#tonight">Tonight</a>: the forecast at 2 m and Pala's estimate for the leaf, for each field.</li>
<li><a href="#pilot">The late pilot</a>: each message Pala sent, and the answer to the 8 AM question that graded it.</li>
<li><a href="#phone">A farmer's reports</a>: this week's mornings, graded against predictions written before them.</li>
<li><a href="#replay">Last winter, replayed</a>: Pala's two rules against the plain 2 m forecast, over 90 nights, every source linked.</li>
<li><a href="#how">How it runs on AWS</a>: Scheduler, Step Functions, Lambda, DynamoDB, S3 and Polly, each with one job.</li>
</ol>
</nav>

<section id="tonight">
<h2>Tonight</h2>
<p class="what">Night of ${esc(nightName(d.nightDate))}. The dark dot is the forecast at 2 m; the blue dot is Pala's estimate for the leaf.</p>
${tonightBlock(d)}
</section>

<section id="pilot">
<h2>The late pilot</h2>
<p class="what">Pala's own runs, each graded by that participant's answer to the 8 AM question. The pilot started late, on the night of 19 Dec, on Telegram, with the developer and members of his family; sending on WhatsApp is blocked while Meta reviews the business account. This shows the system working end to end, not how accurate it is.</p>
${liveBlock(d)}
</section>

<section id="phone">
<h2>What farmers told us by phone</h2>
<p class="what">Asked after the fact, on 20 Dec, about each morning of this week. Memory can be wrong, so these are kept apart from the live answers.</p>
${reportsBlock(d)}
</section>

<section id="replay">
<h2>Last winter, replayed</h2>
<p class="what">Every night from 2 Dec 2025 to 1 Mar 2026: what the forecast said a day ahead, what each rule would have done, and what was reported at Fatehpur the next morning. The rules were frozen before this ran.</p>
${replayBlock(d)}
</section>

<section class="text" id="how">
<h2>How Pala works</h2>
<ul class="how">
<li>Every afternoon, EventBridge Scheduler starts one Step Functions workflow per farmer.</li>
<li>A Lambda function saves the raw forecast to S3 and applies the rule: leaf = 2 m low − gap, with a gap of ${esc(d.rule.gaps.v1.clearCalm)} °C on a clear, calm night.</li>
<li>The farmer gets the warning on Telegram or WhatsApp. The workflow then pauses, holding a task token in DynamoDB, until the farmer taps an answer; the tap arrives through API Gateway and resumes it.</li>
<li>Amazon Polly reads IMD's advice as a Hindi voice note. At 8 AM the workflow asks whether there was frost and grades the night.</li>
<li>Bot tokens live in Secrets Manager, a CloudWatch alarm fires if a night's workflow fails, and the whole stack is one SAM template. <a href="https://github.com/Anish033-coder/pala">Code, data and research on GitHub</a>.</li>
</ul>
</section>

<footer>
<p>Weather data by <a href="https://open-meteo.com/">Open-Meteo.com</a> and <a href="https://api.met.no/">MET Norway</a> (CC BY 4.0). Reported lows from IMD bulletins and news agencies, each linked in the data. The advice is IMD's; for crop questions, call the Kisan Call Centre on 1800-180-1551 (free).</p>
<p>No phone numbers, chat ids or locations are shown here; participants are named only if they agreed. Rule ${esc(d.rule.version)}, commit ${esc(String(d.rule.gitSha).slice(0, 7))}.</p>
</footer>
</main></body></html>`;
}
